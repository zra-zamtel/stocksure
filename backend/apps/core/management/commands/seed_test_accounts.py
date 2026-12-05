"""Test accounts the phone app can sign in to, each set up for one thing to try.

    python manage.py seed_test_accounts            # create the ones that are missing
    python manage.py seed_test_accounts --reset    # delete and rebuild all of them

Each account is made the way a real one is: registration's own create_mobile_owner,
then the shop and its history pushed through the sync upserts with a pull-log row,
so signing in on a phone restores the shop like any other owner's. The history
comes from seed_trading_history, so it runs up to yesterday: the current month
already has sales, and the Tax tab shows something to pay.

The emails are in docs/testing/test-accounts.md. The password is never in the repo
(it is public): it comes from --password or TEST_ACCOUNTS_PASSWORD in backend/.env.
Emails use the reserved .test domain, so nothing is ever delivered; the addresses
are marked verified instead.
"""
import os

from django.core.management import call_command
from django.core.management.base import BaseCommand, CommandError
from django.db import OperationalError, connection, transaction
from django.utils import timezone

from apps.accounts.models import User
from apps.accounts.views import create_mobile_owner
from apps.shops.models import Shop as LegacyShop
from apps.sync import services as sync
from apps.sync.models import Sale, Shop, SyncChange

# email, phone, owner name, shop name, town, TPIN ("" = none), months of history (0 = no shop)
ACCOUNTS = [
    # Quickest first: a history takes many minutes against the shared database.
    ("new.shop@stocksure.test", "260970000113", "Bwalya Test", "", "", "", 0),
    ("no.tpin@stocksure.test", "260970000112", "Chanda Test", "Chanda Fashion", "Kabwe", "", 1),
    ("tax.ready@stocksure.test", "260970000111", "Mwila Test", "Mwila Shoes", "Lusaka", "1001234567", 3),
]

HISTORY_ATTEMPTS = 3


class Command(BaseCommand):
    help = "Create test owner accounts with synced shops and trading history for phone testing."

    def add_arguments(self, parser):
        parser.add_argument("--reset", action="store_true", help="Delete the test accounts first.")
        parser.add_argument("--password", help="Password for all of them. Default: TEST_ACCOUNTS_PASSWORD.")

    def handle(self, *args, **opts):
        password = opts["password"] or os.environ.get("TEST_ACCOUNTS_PASSWORD", "")
        if len(password) < 8:
            raise CommandError("Set TEST_ACCOUNTS_PASSWORD in backend/.env (8+ characters) or pass --password.")
        if opts["reset"]:
            phones = [row[1] for row in ACCOUNTS]
            with transaction.atomic():
                LegacyShop.objects.filter(owner__phone__in=phones).delete()
                User.objects.filter(phone__in=phones).delete()
            self.stdout.write("Removed the earlier test accounts.")

        # Each step is skipped when it is already there, so a run that stopped
        # halfway (the database connection dropped) finishes when run again.
        for email, phone, name, shop_name, town, tpin, months in ACCOUNTS:
            owner = User.objects.filter(phone=phone).first()
            if owner is None:
                if User.objects.filter(email=email).exists():
                    self.stdout.write(self.style.WARNING(f"  {email}: taken by another account, skipped"))
                    continue
                with transaction.atomic():
                    owner = create_mobile_owner(
                        phone=phone, password=password, name=name, email=email,
                        client_id=None, email_verified=True,
                    )
            if months:
                shop = Shop.objects.filter(id=f"test-shop-{phone}").first()
                if shop is None:
                    with transaction.atomic():
                        shop = self._shop(owner, shop_name, town, tpin)
                prefix = f"t{phone[-3:]}-"
                self._history(shop, months, prefix)
            what = "no shop yet: starts at setup" if not months else (
                f"{shop_name}, {months} months of sales, " + ("TPIN set" if tpin else "no TPIN")
            )
            self.stdout.write(self.style.SUCCESS(f"  {email}: {what}"))

        self.stdout.write("Logins: docs/testing/test-accounts.md")

    def _history(self, shop, months, prefix):
        """seed_trading_history in one transaction; a dropped connection rolls it
        back whole, so try again on a fresh connection."""
        for attempt in range(1, HISTORY_ATTEMPTS + 1):
            try:
                if Sale.objects.filter(shop=shop, id__startswith=prefix).exists():
                    return
                call_command(
                    "seed_trading_history", shop=shop.id, months=months,
                    id_prefix=prefix, stdout=self.stdout,
                )
                return
            except OperationalError as cause:
                if attempt == HISTORY_ATTEMPTS:
                    raise
                self.stdout.write(self.style.WARNING(f"  Lost the database ({cause}). Trying again."))
                connection.close()

    def _shop(self, owner, name, town, tpin):
        """The shop exactly as the phone's onboarding pushes it, finished."""
        now = timezone.now().isoformat()
        payload = {
            "id": f"test-shop-{owner.phone}", "name": name, "type": "shoes", "profileId": "fashion",
            "town": town, "currency": "ZMW", "language": "en", "usesBarcodes": False,
            "lowStockDefault": 3, "providers": ["MTN", "Airtel", "Zamtel"],
            "turnoverTaxRegistered": bool(tpin), "tpin": tpin or None,
            "onboardingCompleted": True, "createdAt": now, "updatedAt": now,
        }
        shop = sync.upsert_shop(payload, owner)
        SyncChange.objects.create(
            shop=shop, queue_id=f"test-q-shop-{owner.phone}", entity="shop", entity_id=shop.id,
            operation="create", payload=payload, client_created_at=timezone.now(),
        )
        return shop
