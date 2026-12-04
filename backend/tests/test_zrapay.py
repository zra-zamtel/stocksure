import json
from datetime import timedelta
from unittest import mock

from django.test import TestCase, override_settings
from django.utils import timezone

from apps.sync.models import Shop, SyncChange, TaxPeriod, TaxPotEntry
from apps.zrapay.models import ZraPayment

from .test_sync import NOW, SyncBase, auth

TPIN = "1002003004"
ZAMTEL = "0955123456"


@override_settings(COLLECTIONS_SIMULATED_DELAY_SECONDS=5)
class PayZraTests(SyncBase, TestCase):
    def setUp(self):
        super().setUp()
        self.push_schema()
        period = {
            "id": "tax_1", "startsOn": "2026-11-01", "endsOn": "2026-11-30", "turnover": 45000,
            "rateUsed": 0.05, "estimatedTax": 2250, "dueOn": "2026-12-14", "paid": False,
            "createdAt": NOW, "updatedAt": NOW,
        }
        pot = {"id": "pot_1", "periodId": "tax_1", "amount": 2250, "kind": "top_up", "createdAt": NOW, "updatedAt": NOW}
        response = self.push(
            [self.change("q_tax", "tax_period", "tax_1", period), self.change("q_pot", "tax_pot_entry", "pot_1", pot)]
        )
        self.assertEqual(response.json()["rejected"], [])

    def pay(self, phone=ZAMTEL, tpin=TPIN, user=None, period="tax_1"):
        return self.client.post(
            "/api/v1/zra/payments",
            data=json.dumps({"shopId": "shop_1", "periodId": period, "phone": phone, "tpin": tpin}),
            content_type="application/json",
            **auth(user or self.owner),
        )

    def poll(self, prn, after_seconds=0):
        later = timezone.now() + timedelta(seconds=after_seconds)
        with mock.patch("django.utils.timezone.now", return_value=later):
            return self.client.get(f"/api/v1/zra/payments/{prn}", **auth(self.owner)).json()

    def test_one_tap_gets_a_prn_for_what_is_in_the_pot_and_waits_for_approval(self):
        response = self.pay()

        self.assertEqual(response.status_code, 201, response.content)
        body = response.json()
        self.assertRegex(body["prn"], r"^\d{12}$")
        self.assertEqual(body["amount"], 2250)
        self.assertEqual(body["status"], "waiting")
        self.assertEqual(body["tpin"], TPIN)
        self.assertEqual(Shop.objects.get(id="shop_1").tpin, TPIN)
        expires = timezone.datetime.fromisoformat(body["prnExpiresAt"])
        self.assertAlmostEqual((expires - timezone.now()).days, 6, delta=1)

    def test_once_approved_the_pot_is_paid_and_the_period_closed(self):
        prn = self.pay().json()["prn"]

        self.assertEqual(self.poll(prn)["status"], "waiting")
        body = self.poll(prn, after_seconds=6)

        self.assertEqual(body["status"], "paid")
        self.assertTrue(body["zraReceiptNo"])
        self.assertTrue(body["walletReference"].startswith("ZK"))
        entry = TaxPotEntry.objects.get(kind="paid")
        self.assertEqual((entry.amount, entry.reference), (2250, prn))
        self.assertTrue(TaxPeriod.objects.get(id="tax_1").paid)
        self.assertEqual({c["entity"] for c in body["changes"]}, {"tax_pot_entry", "tax_period"})
        # The phone also gets both through the normal pull.
        pulled = self.client.get("/api/v1/sync/pull?cursor=0", **auth(self.owner)).json()["changes"]
        self.assertIn(entry.id, [c["entityId"] for c in pulled])

    def test_polling_again_after_paying_does_not_pay_twice(self):
        prn = self.pay().json()["prn"]
        self.poll(prn, after_seconds=6)
        self.poll(prn, after_seconds=7)
        self.assertEqual(TaxPotEntry.objects.filter(kind="paid").count(), 1)

    def test_a_paid_period_cannot_be_paid_again(self):
        prn = self.pay().json()["prn"]
        self.poll(prn, after_seconds=6)
        response = self.pay()
        self.assertEqual(response.status_code, 400)
        self.assertIn("already paid", response.json()["detail"])

    def test_a_declined_payment_keeps_its_prn_for_the_next_try(self):
        first = self.pay(phone="0955123000").json()
        self.assertEqual(self.poll(first["prn"], after_seconds=6)["status"], "failed")

        second = self.pay().json()

        self.assertEqual(second["prn"], first["prn"])
        self.assertEqual(second["status"], "waiting")
        self.assertEqual(ZraPayment.objects.count(), 1)

    def test_an_unanswered_prompt_fails_after_two_minutes(self):
        prn = self.pay(phone="0955123111").json()["prn"]
        self.assertEqual(self.poll(prn, after_seconds=60)["status"], "waiting")
        body = self.poll(prn, after_seconds=121)
        self.assertEqual(body["status"], "failed")
        self.assertIn("no answer", body["failure"])

    def test_only_zamtel_numbers_are_taken(self):
        response = self.pay(phone="0971234567")
        self.assertEqual(response.status_code, 400)
        self.assertIn("Zamtel", response.json()["detail"])

    def test_a_tpin_needs_ten_digits(self):
        response = self.pay(tpin="123")
        self.assertEqual(response.status_code, 400)

    def test_an_empty_pot_has_nothing_to_pay(self):
        TaxPotEntry.objects.all().delete()
        response = self.pay()
        self.assertEqual(response.status_code, 400)

    def test_an_unsynced_period_asks_for_a_sync(self):
        self.assertEqual(self.pay(period="tax_unknown").status_code, 409)

    def test_staff_cannot_pay(self):
        self.assertIn(self.pay(user=self.staff).status_code, (403, 404))

    def test_the_latest_payment_for_a_period_can_be_read_back(self):
        prn = self.pay().json()["prn"]
        body = self.client.get(
            "/api/v1/zra/payments?shopId=shop_1&periodId=tax_1", **auth(self.owner)
        ).json()
        self.assertEqual(body["payment"]["prn"], prn)
        self.assertEqual(body["tpin"], TPIN)
        self.assertFalse(SyncChange.objects.filter(entity="tax_pot_entry", entity_id__startswith="pot_zra").exists())
