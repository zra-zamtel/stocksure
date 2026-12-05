from io import StringIO

from django.core.cache import cache
from django.core.management import CommandError, call_command
from django.test import TestCase

from apps.accounts.models import User
from apps.core.management.commands.seed_test_accounts import ACCOUNTS
from apps.shops.models import Shop as LegacyShop
from apps.sync.models import Sale, Shop
from apps.trading_record.management.commands.seed_trading_history import (
    Command as SeedHistory,
)

from .test_sync import auth

PASSWORD = "only-for-this-test"


class SeedTestAccountsTests(TestCase):
    def setUp(self):
        cache.clear()
        call_command("seed_test_accounts", password=PASSWORD, stdout=StringIO())

    def test_every_account_signs_in_with_email(self):
        for email, *_ in ACCOUNTS:
            response = self.client.post(
                "/api/v1/auth/login", {"email": email, "password": PASSWORD}, content_type="application/json"
            )
            self.assertEqual(response.status_code, 200, email)

    def test_a_phone_restores_the_shop_first_then_its_sales(self):
        owner = User.objects.get(email="tax.ready@stocksure.test")
        changes = self.client.get("/api/v1/sync/pull?cursor=0&limit=500", **auth(owner)).json()["changes"]
        self.assertEqual(changes[0]["entity"], "shop")
        self.assertTrue(changes[0]["payload"]["onboardingCompleted"])
        self.assertEqual(changes[0]["payload"]["tpin"], "1001234567")
        self.assertIn("sale", {change["entity"] for change in changes})
        # One shop per owner: the registration placeholder was adopted, not left behind.
        self.assertEqual(Shop.objects.filter(owner=owner).count(), 1)

    def test_every_pulled_row_is_one_the_phone_can_store(self):
        """What made the restore fail on a phone: variants pulled before their
        product, empty-string barcodes (the phone's unique index allows one),
        and sales without recordedBy (NOT NULL on the phone)."""
        owner = User.objects.get(email="tax.ready@stocksure.test")
        seen: set[str] = set()
        cursor = "0"
        while True:
            page = self.client.get(f"/api/v1/sync/pull?cursor={cursor}&limit=500", **auth(owner)).json()
            for change in page["changes"]:
                payload = change["payload"]
                if change["entity"] == "product_variant":
                    self.assertIn(payload["productId"], seen, change["entityId"])
                    self.assertNotEqual(payload.get("barcode"), "")
                if change["entity"] == "stock_movement":
                    self.assertIn(payload["variantId"], seen, change["entityId"])
                if change["entity"] == "sale":
                    self.assertTrue(payload["sale"].get("recordedBy"), change["entityId"])
                    for line in payload["lines"]:
                        self.assertIn(line["variantId"], seen, change["entityId"])
                seen.add(change["entityId"])
            if len(page["changes"]) < 500:
                break
            cursor = page["nextCursor"]

    def test_the_new_shop_account_has_nothing_to_restore(self):
        owner = User.objects.get(email="new.shop@stocksure.test")
        self.assertFalse(Sale.objects.filter(shop__owner=owner).exists())

    def test_a_run_that_stopped_halfway_finishes_when_run_again(self):
        # As the dropped connection left it: no.tpin has its shop but its history
        # rolled back, and new.shop was never made.
        owner = User.objects.get(email="no.tpin@stocksure.test")
        history = SeedHistory()
        history.prefix = "t112-"
        history._reset(Shop.objects.get(owner=owner))
        LegacyShop.objects.filter(owner__email="new.shop@stocksure.test").delete()
        User.objects.get(email="new.shop@stocksure.test").delete()
        call_command("seed_test_accounts", password=PASSWORD, stdout=StringIO())
        self.assertTrue(Sale.objects.filter(shop__owner=owner).exists())
        self.assertTrue(User.objects.filter(email="new.shop@stocksure.test").exists())

    def test_refuses_without_a_password(self):
        with self.assertRaises(CommandError):
            call_command("seed_test_accounts", password="", stdout=StringIO())

    def test_running_again_keeps_the_accounts_and_reset_rebuilds_them(self):
        call_command("seed_test_accounts", password=PASSWORD, stdout=StringIO())
        self.assertEqual(User.objects.filter(email__endswith="@stocksure.test").count(), len(ACCOUNTS))
        call_command("seed_test_accounts", password=PASSWORD, reset=True, stdout=StringIO())
        self.assertEqual(User.objects.filter(email__endswith="@stocksure.test").count(), len(ACCOUNTS))
