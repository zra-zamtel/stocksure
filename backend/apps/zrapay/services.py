"""Pay turnover tax to ZRA from Zamtel Money, in one tap.

The owner taps Pay with the amount (the estimate, which they may change),
gives their Zamtel Money number once, and approves the prompt on their phone.
Behind that, StockSure does the two steps ZRA needs:

1. Make a PRN for that amount (simulated TaxOnline). An unused PRN expires
   after 7 days; trying again with the same amount within that time reuses it.
2. Ask Zamtel Money to pay that PRN. The approval happens in Zamtel's own
   prompt, so StockSure never sees the PIN.

In practice mode there is no real prompt: the app shows a practice one and
sends the owner's answer here (practice_answer). Nothing is paid until then;
an unanswered prompt fails after two minutes.

When the money has gone, the server marks the tax period paid and the phone
gets it through the normal sync.
"""

import secrets
from datetime import timedelta

from django.core.exceptions import ValidationError
from django.db import transaction
from django.utils import timezone

from apps.core.utils import validate_zm_phone
from apps.smartinvoice.services import SmartInvoiceError, normalise_tpin
from apps.sync.models import SyncChange, TaxPeriod
from apps.sync.services import tax_period_payload
from apps.ussd.momo import network_for

from .models import ZraPayment

PRN_LIFETIME = timedelta(days=7)
# How long the owner has to approve before we call it unanswered.
APPROVAL_WINDOW = timedelta(minutes=2)


class PayError(Exception):
    """A reason the payment cannot go ahead, safe to show the owner."""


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


def _amount(raw) -> int:
    """Ngwee as a positive whole number."""
    try:
        amount = int(raw)
    except (TypeError, ValueError) as exc:
        raise PayError("Enter the amount to pay.") from exc
    if amount <= 0:
        raise PayError("Enter the amount to pay.")
    return amount


def start(*, shop, period: TaxPeriod, phone: str, amount, tpin: str | None = None) -> ZraPayment:
    """Get a PRN for the amount and send the Zamtel Money prompt."""
    amount = _amount(amount)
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


def _complete(payment: ZraPayment, now) -> ZraPayment:
    """The money went: close the period."""
    period = TaxPeriod.objects.select_for_update().get(pk=payment.period_id)
    period.paid = True
    period.updated_at = now
    period.save(update_fields=["paid", "updated_at"])
    SyncChange.objects.create(
        shop=payment.shop, entity="tax_period", entity_id=period.id, operation="update", payload=tax_period_payload(period)
    )
    payment.status = ZraPayment.Status.PAID
    payment.paid_at = now
    payment.zra_receipt_no = f"ZRA{now:%y%m%d}{secrets.randbelow(10**6):06d}"
    payment.wallet_reference = f"ZK{secrets.token_hex(4).upper()}"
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
        # Practice payments wait for practice_answer; nothing approves them by itself.
        if now - payment.asked_at >= APPROVAL_WINDOW:
            return _fail(payment, "Zamtel Money got no answer. Tap Pay to try again.")
        return payment


def practice_answer(payment: ZraPayment, *, approve: bool) -> ZraPayment:
    """The owner's answer to the practice Zamtel Money prompt shown in the app."""
    if not payment.simulated:
        raise PayError("Approve this payment in the Zamtel Money prompt on your phone.")
    payment = check(payment)
    if payment.status != ZraPayment.Status.WAITING:
        return payment
    now = timezone.now()
    with transaction.atomic():
        payment = ZraPayment.objects.select_for_update().get(pk=payment.pk)
        if payment.status != ZraPayment.Status.WAITING:
            return payment
        if not approve:
            return _fail(payment, "You declined the payment.")
        return _complete(payment, now)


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
        # The same record the next pull brings, so the phone can show it now.
        body["changes"] = [
            {
                "entity": "tax_period",
                "entityId": payment.period_id,
                "operation": "update",
                "payload": tax_period_payload(payment.period),
            },
        ]
    return body
