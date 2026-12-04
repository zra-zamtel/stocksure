"""Pay turnover tax to ZRA from Zamtel Money, in one tap.

The owner taps Pay, gives their Zamtel Money number once, and approves the
prompt on their phone. Behind that, StockSure does the two steps ZRA needs:

1. Make a PRN for the amount in the TaxPot (simulated TaxOnline). An unused
   PRN expires after 7 days; trying again within that time reuses it.
2. Ask Zamtel Money to pay that PRN (simulated request to pay). The approval
   happens in Zamtel's own prompt, so StockSure never sees the PIN.

When the money has gone, the server writes the "paid" pot entry and marks the
tax period paid, and the phone gets both through the normal sync.

The Zamtel Money side is the same simulated provider that request to pay
uses (apps.collections.providers.SimulatedProvider), so its practice numbers
behave the same: a number ending in 000 declines and one ending in 111 never
answers.
"""

import secrets
from datetime import timedelta
from types import SimpleNamespace

from django.core.exceptions import ValidationError
from django.db import transaction
from django.db.models import Case, F, IntegerField, Sum, When
from django.utils import timezone

from apps.collections.providers import SimulatedProvider
from apps.core.utils import validate_zm_phone
from apps.smartinvoice.services import SmartInvoiceError, normalise_tpin
from apps.sync.models import SyncChange, TaxPeriod, TaxPotEntry
from apps.sync.services import tax_period_payload
from apps.ussd.momo import network_for

from .models import ZraPayment

PRN_LIFETIME = timedelta(days=7)
# How long the owner has to approve before we call it unanswered.
APPROVAL_WINDOW = timedelta(minutes=2)


class PayError(Exception):
    """A reason the payment cannot go ahead, safe to show the owner."""


def pot_balance(period: TaxPeriod) -> int:
    signed = Case(When(kind=TaxPotEntry.Kind.PAID, then=-F("amount")), default=F("amount"), output_field=IntegerField())
    return period.pot_entries.aggregate(total=Sum(signed))["total"] or 0


def _zamtel_number(raw: str) -> str:
    try:
        phone = validate_zm_phone(raw or "")
    except ValidationError as exc:
        raise PayError(exc.messages[0]) from exc
    if network_for(phone) != "Zamtel":
        raise PayError("Use a Zamtel number (095 or 075) for Zamtel Money.")
    return phone


def _new_prn() -> str:
    while True:
        prn = str(secrets.randbelow(9 * 10**11) + 10**11)
        if not ZraPayment.objects.filter(prn=prn).exists():
            return prn


def _shop_tpin(shop, raw: str | None) -> str:
    current = "".join(ch for ch in (shop.tpin or "") if ch.isdigit())
    if len(current) == 10 and not raw:
        return current
    try:
        tpin = normalise_tpin(raw or current)
    except SmartInvoiceError as exc:
        raise PayError(str(exc)) from exc
    if shop.tpin != tpin:
        shop.tpin = tpin
        shop.save(update_fields=["tpin"])
    return tpin


def start(*, shop, period: TaxPeriod, phone: str, tpin: str | None = None) -> ZraPayment:
    """Get a PRN for what is in the pot and send the Zamtel Money prompt."""
    phone = _zamtel_number(phone)
    tpin = _shop_tpin(shop, tpin)
    now = timezone.now()
    with transaction.atomic():
        period = TaxPeriod.objects.select_for_update().get(pk=period.pk)
        if period.paid:
            raise PayError("This tax period is already paid.")
        waiting = period.zra_payments.filter(status=ZraPayment.Status.WAITING).first()
        if waiting and now - waiting.asked_at < APPROVAL_WINDOW:
            return waiting  # a second tap while the prompt is open
        amount = pot_balance(period)
        if amount <= 0:
            raise PayError("There is nothing in the TaxPot to pay.")
        # A PRN that is still valid for the same amount is used again.
        payment = (
            period.zra_payments.exclude(status=ZraPayment.Status.PAID)
            .filter(amount=amount, prn_expires_at__gt=now)
            .first()
        )
        if payment is None:
            payment = ZraPayment(
                shop=shop,
                period=period,
                prn=_new_prn(),
                amount=amount,
                prn_expires_at=now + PRN_LIFETIME,
            )
        payment.tpin = tpin
        payment.phone = phone
        payment.status = ZraPayment.Status.WAITING
        payment.failure = ""
        payment.asked_at = now
        payment.save()
    return payment


def _fail(payment: ZraPayment, reason: str) -> ZraPayment:
    payment.status = ZraPayment.Status.FAILED
    payment.failure = reason
    payment.save(update_fields=["status", "failure"])
    return payment


def _complete(payment: ZraPayment, now, wallet_reference: str) -> ZraPayment:
    """The money went: record it in the pot and close the period."""
    period = TaxPeriod.objects.select_for_update().get(pk=payment.period_id)
    entry = TaxPotEntry.objects.create(
        id=f"pot_zra_{payment.prn}",
        shop=payment.shop,
        period=period,
        amount=payment.amount,
        kind=TaxPotEntry.Kind.PAID,
        reference=payment.prn,
        created_at=now,
        updated_at=now,
    )
    period.paid = True
    period.updated_at = now
    period.save(update_fields=["paid", "updated_at"])
    SyncChange.objects.create(
        shop=payment.shop, entity="tax_pot_entry", entity_id=entry.id, operation="create", payload=pot_entry_payload(entry)
    )
    SyncChange.objects.create(
        shop=payment.shop, entity="tax_period", entity_id=period.id, operation="update", payload=tax_period_payload(period)
    )
    payment.status = ZraPayment.Status.PAID
    payment.paid_at = now
    payment.zra_receipt_no = f"ZRA{now:%y%m%d}{secrets.randbelow(10**6):06d}"
    payment.wallet_reference = wallet_reference
    payment.pot_entry_id = entry.id
    payment.save()
    return payment


def check(payment: ZraPayment) -> ZraPayment:
    """Where the payment stands now (simulated Zamtel Money answer)."""
    if payment.status != ZraPayment.Status.WAITING:
        return payment
    now = timezone.now()
    with transaction.atomic():
        payment = ZraPayment.objects.select_for_update().get(pk=payment.pk)
        if payment.status != ZraPayment.Status.WAITING:
            return payment
        if payment.prn_expires_at <= now:
            return _fail(payment, "This PRN has expired. Tap Pay again for a new one.")
        # Ask Zamtel Money the way request to pay does; the prompt was sent at asked_at.
        answer = SimulatedProvider().check(
            SimpleNamespace(created_at=payment.asked_at, phone=payment.phone, provider="Zamtel")
        )
        if answer.status == "successful":
            return _complete(payment, now, answer.reference)
        if answer.status == "failed":
            return _fail(payment, "The payment was declined on the phone.")
        if now - payment.asked_at >= APPROVAL_WINDOW:
            return _fail(payment, "Zamtel Money got no answer. Tap Pay to try again.")
        return payment


def pot_entry_payload(entry: TaxPotEntry) -> dict:
    return {
        "id": entry.id,
        "periodId": entry.period_id,
        "amount": entry.amount,
        "kind": entry.kind,
        "reference": entry.reference,
        "createdAt": entry.created_at.isoformat(),
        "updatedAt": entry.updated_at.isoformat(),
    }


def payload(payment: ZraPayment) -> dict:
    body = {
        "prn": payment.prn,
        "periodId": payment.period_id,
        "tpin": payment.tpin,
        "amount": payment.amount,
        "prnExpiresAt": payment.prn_expires_at.isoformat(),
        "phone": payment.phone,
        "status": payment.status,
        "failure": payment.failure,
        "askedAt": payment.asked_at.isoformat(),
        "paidAt": payment.paid_at.isoformat() if payment.paid_at else None,
        "zraReceiptNo": payment.zra_receipt_no,
        "walletReference": payment.wallet_reference,
        "simulated": payment.simulated,
        "changes": [],
    }
    if payment.status == ZraPayment.Status.PAID:
        # The same records the next pull brings, so the phone can show them now.
        entry = TaxPotEntry.objects.get(id=payment.pot_entry_id)
        body["changes"] = [
            {"entity": "tax_pot_entry", "entityId": entry.id, "operation": "create", "payload": pot_entry_payload(entry)},
            {
                "entity": "tax_period",
                "entityId": payment.period_id,
                "operation": "update",
                "payload": tax_period_payload(payment.period),
            },
        ]
    return body
