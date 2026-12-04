"""Populate the database from a JSON mock-data file (default: backend/data/mock_data.json)."""

import json
from decimal import Decimal
from pathlib import Path

from django.conf import settings
from django.contrib.auth.hashers import make_password
from django.core.management import call_command
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.utils import timezone
from django.utils.dateparse import parse_datetime

from apps.accounts.models import StaffProfile, User
from apps.shops.models import Membership
from apps.shops.models import Shop as LegacyShop
from apps.sync import services as sync
from apps.sync.models import Shop as SyncShop
from apps.sync.models import SyncChange


def _default_json_path() -> Path:
    return Path(settings.BASE_DIR) / "data" / "mock_data.json"


def _parse_ts(raw: str | None):
    if not raw:
        return timezone.now()
    parsed = parse_datetime(raw)
    if parsed is None:
        return timezone.now()
    return timezone.make_aware(parsed) if timezone.is_naive(parsed) else parsed


def _record_sync_change(
    shop: SyncShop,
    entity: str,
    entity_id: str,
    payload: dict,
    client_created_at=None,
) -> bool:
    """Append a pull-log row once per (shop, queue_id) so mobile clients can pull mock data."""
    queue_id = f"mock-q-{entity}-{entity_id}"
    if SyncChange.objects.filter(shop=shop, queue_id=queue_id).exists():
        return False
    SyncChange.objects.create(
        shop=shop,
        queue_id=queue_id,
        entity=entity,
        entity_id=entity_id,
        operation="create",
        payload=payload,
        client_created_at=client_created_at,
    )
    return True


def _ensure_owner(item: dict) -> User:
    phone = item["phone"]
    user = User.objects.filter(phone=phone).first()
    if user is None:
        user = User.objects.create_user(
            phone=phone,
            password=item.get("password") or None,
            full_name=item.get("full_name", ""),
            email=item.get("email", ""),
            language=item.get("language", User.Language.ENGLISH),
        )
    if item.get("email_verified", True) and user.email and user.email_verified_at is None:
        user.email_verified_at = timezone.now()
        user.save(update_fields=["email_verified_at"])
    return user


def _ensure_shop(item: dict, owner: User) -> tuple[LegacyShop, SyncShop]:
    legacy_shop, _ = LegacyShop.objects.get_or_create(
        owner=owner,
        name=item["name"],
        defaults={
            "town": item.get("town", ""),
            "mode": item.get("mode", LegacyShop.Mode.FULL),
            "tpin": item.get("tpin", ""),
            "zamtel_merchant_number": item.get("zamtelMerchantNumber", ""),
            "cash_tolerance": Decimal(str(item.get("cashTolerance", "0.00"))),
        },
    )
    Membership.objects.get_or_create(
        user=owner,
        shop=legacy_shop,
        defaults={"role": Membership.Role.OWNER},
    )
    sync_shop = sync.upsert_shop(item, owner)
    _record_sync_change(
        sync_shop,
        "shop",
        sync_shop.id,
        item,
        _parse_ts(item.get("createdAt")),
    )
    return legacy_shop, sync_shop


def _ensure_assistant(item: dict, legacy_shop: LegacyShop) -> User:
    phone = item["phone"]
    user = User.objects.filter(phone=phone).first()
    if user is None:
        user = User.objects.create_user(
            phone=phone,
            password=None,
            full_name=item.get("full_name", ""),
            language=item.get("language", User.Language.ENGLISH),
        )
    Membership.objects.get_or_create(
        user=user,
        shop=legacy_shop,
        defaults={"role": Membership.Role.ASSISTANT},
    )
    StaffProfile.objects.get_or_create(
        user=user,
        defaults={
            "pin_verifier": make_password(str(item.get("pin", "1234"))),
            "must_change_pin": bool(item.get("must_change_pin", False)),
        },
    )
    return user


class Command(BaseCommand):
    help = "Load mock data from a JSON file into the configured database (PostgreSQL or SQLite)."

    def add_arguments(self, parser):
        parser.add_argument(
            "--json",
            default=str(_default_json_path()),
            help="Path to the JSON mock data file.",
        )
        parser.add_argument(
            "--reset",
            action="store_true",
            help="Delete existing shops and users listed in the JSON file before seeding.",
        )
        parser.add_argument(
            "--dry-run",
            action="store_true",
            help="Run inside a rolled-back transaction to validate JSON and DB writes without saving.",
        )
        parser.add_argument(
            "--skip-base",
            action="store_true",
            help="Skip seeding default ZRA tax rules, app configs, and TaxMate guidance.",
        )

    def handle(self, *args, **opts):
        json_path = Path(opts["json"])
        if not json_path.exists():
            raise CommandError(f"Mock data file not found: {json_path}")

        try:
            data = json.loads(json_path.read_text(encoding="utf-8"))
        except json.JSONDecodeError as exc:
            raise CommandError(f"Invalid JSON in {json_path}: {exc}") from exc

        if not opts["skip_base"]:
            call_command("seed_tax_rules", verbosity=0)
            call_command("seed_config", verbosity=0)
            call_command("seed_taxmate", mark_reviewed=True, verbosity=0)

        with transaction.atomic():
            if opts["reset"]:
                self._reset(data)

            counts = self._populate(data)

            if opts["dry_run"]:
                transaction.set_rollback(True)

        summary = ", ".join(f"{k}={v}" for k, v in counts.items())
        if opts["dry_run"]:
            self.stdout.write(self.style.WARNING(f"Dry run complete (rolled back): {summary}"))
        else:
            self.stdout.write(self.style.SUCCESS(f"Populated database from {json_path.name}: {summary}"))

    def _reset(self, data: dict) -> None:
        shop_ids = [s["id"] for s in data.get("shops", []) if s.get("id")]
        owner_phones = [o["phone"] for o in data.get("owners", []) if o.get("phone")]
        assistant_phones = [a["phone"] for a in data.get("assistants", []) if a.get("phone")]

        if shop_ids:
            SyncShop.objects.filter(id__in=shop_ids).delete()
        if owner_phones:
            LegacyShop.objects.filter(owner__phone__in=owner_phones).delete()
        all_phones = owner_phones + assistant_phones
        if all_phones:
            User.objects.filter(phone__in=all_phones).delete()

    def _populate(self, data: dict) -> dict[str, int]:
        owners_by_phone = {item["phone"]: _ensure_owner(item) for item in data.get("owners", [])}

        legacy_shops: dict[str, LegacyShop] = {}
        sync_shops: dict[str, SyncShop] = {}
        for item in data.get("shops", []):
            owner = owners_by_phone.get(item["ownerPhone"])
            if owner is None:
                raise CommandError(f"Shop {item['id']} references unknown ownerPhone {item['ownerPhone']}.")
            legacy_shop, sync_shop = _ensure_shop(item, owner)
            legacy_shops[sync_shop.id] = legacy_shop
            sync_shops[sync_shop.id] = sync_shop

        users_by_phone = dict(owners_by_phone)
        for item in data.get("assistants", []):
            legacy_shop = legacy_shops.get(item["shopId"])
            if legacy_shop is None:
                raise CommandError(f"Assistant {item['phone']} references unknown shopId {item['shopId']}.")
            assistant = _ensure_assistant(item, legacy_shop)
            users_by_phone[assistant.phone] = assistant

        def shop_for(payload: dict) -> SyncShop:
            sid = payload.get("shopId")
            shop = sync_shops.get(sid)
            if shop is None:
                raise CommandError(f"Record {payload.get('id')} references unknown shopId {sid}.")
            return shop

        simple_entities = [
            ("products", "product", sync.upsert_product),
            ("product_variants", "product_variant", sync.upsert_variant),
            ("stock_movements", "stock_movement", sync.insert_movement),
            ("mobile_money_txns", "mobile_money_txn", sync.upsert_mobile_money_txn),
            ("expenses", "expense", sync.upsert_expense),
            ("money_movements", "money_movement", sync.upsert_money_movement),
            ("reconciliations", "reconciliation", sync.upsert_reconciliation),
            ("reconciliation_items", "reconciliation_item", sync.upsert_reconciliation_item),
            ("tax_periods", "tax_period", sync.upsert_tax_period),
            ("tax_pot_entries", "tax_pot_entry", sync.upsert_tax_pot_entry),
        ]

        counts: dict[str, int] = {
            "owners": len(owners_by_phone),
            "assistants": len(data.get("assistants", [])),
            "shops": len(sync_shops),
        }

        for section, entity_name, fn in simple_entities:
            items = data.get(section, [])
            for item in items:
                shop = shop_for(item)
                fn(item, shop)
                _record_sync_change(shop, entity_name, item["id"], item, _parse_ts(item.get("createdAt")))
            counts[section] = len(items)

        sales_items = data.get("sales", [])
        for entry in sales_items:
            shop = shop_for(entry)
            sale_body = entry["sale"]
            recorder_phone = entry.get("recordedByPhone")
            recorder = users_by_phone.get(recorder_phone) if recorder_phone else shop.owner
            if recorder is None:
                raise CommandError(f"Sale {sale_body['id']} references unknown recordedByPhone {recorder_phone}.")
            is_owner = recorder.id == shop.owner_id
            sync.upsert_sale(entry, shop, sale_body["id"], recorder, owner=is_owner)
            _record_sync_change(
                shop,
                "sale",
                sale_body["id"],
                entry,
                _parse_ts(sale_body.get("createdAt")),
            )
        counts["sales"] = len(sales_items)
        return counts
