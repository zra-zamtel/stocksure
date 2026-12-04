from datetime import timedelta

from django.test import override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from apps.collections.models import PaymentRequest

from .helpers import BaseTestCase, client_for, make_shop

URL = "/api/v1/collections/request-to-pay"


def age(request_id, seconds):
    """Pretend the request was sent `seconds` ago."""
    PaymentRequest.objects.filter(pk=request_id).update(
        created_at=timezone.now() - timedelta(seconds=seconds)
    )


@override_settings(COLLECTIONS_SIMULATED_DELAY_SECONDS=5, COLLECTIONS_TIMEOUT_SECONDS=120)
class RequestToPayTests(BaseTestCase):
    def setUp(self):
        super().setUp()
        self.shop, self.owner, self.assistant = make_shop()
        self.client = client_for(self.assistant)

    def ask(self, request_id="req_0000001", phone="0971234567", amount=25000, provider="MTN"):
        return self.client.post(
            URL, {"id": request_id, "provider": provider, "phone": phone, "amount": amount}, format="json"
        )

    def poll(self, request_id="req_0000001"):
        return self.client.get(f"{URL}/{request_id}")

    def answer(self, approve=True, request_id="req_0000001"):
        return self.client.post(f"{URL}/{request_id}/practice", {"approve": approve}, format="json")

    def test_staff_can_ask_and_it_starts_pending(self):
        response = self.ask()

        self.assertEqual(response.status_code, 201, response.content)
        body = response.json()
        self.assertEqual(body["status"], "pending")
        self.assertEqual(body["phone"], "260971234567")
        self.assertEqual(body["amount"], 25000)
        self.assertEqual(body["reference"], "")
        self.assertTrue(body["simulated"])

    def test_it_waits_for_the_practice_prompt_then_the_customer_approves(self):
        self.ask()
        # Time alone never approves a request from the app.
        age("req_0000001", 60)
        self.assertEqual(self.poll().json()["status"], "pending")

        body = self.answer().json()

        self.assertEqual(body["status"], "successful")
        self.assertTrue(body["reference"].startswith("MPSIM"))
        self.assertIsNotNone(body["completedAt"])
        # The answer is stored: a later poll returns the same reference.
        self.assertEqual(self.poll().json()["reference"], body["reference"])

    def test_the_customer_can_decline(self):
        self.ask()

        body = self.answer(approve=False).json()

        self.assertEqual(body["status"], "failed")
        self.assertIn("declined", body["reason"])

    def test_answering_after_it_settled_changes_nothing(self):
        self.ask()
        self.answer()
        self.assertEqual(self.answer(approve=False).json()["status"], "successful")

    @override_settings(COLLECTIONS_PROVIDER="apps.collections.providers.LipilaProvider")
    def test_a_real_provider_refuses_practice_answers(self):
        self.assertEqual(self.answer().status_code, 400)

    def test_no_answer_expires(self):
        self.ask()
        age("req_0000001", 60)
        self.assertEqual(self.poll().json()["status"], "pending")

        age("req_0000001", 121)
        self.assertEqual(self.poll().json()["status"], "expired")

    def test_sending_the_same_id_again_does_not_ask_twice(self):
        self.ask()
        again = self.ask(amount=99900)

        self.assertEqual(again.status_code, 200)
        self.assertEqual(again.json()["amount"], 25000)
        self.assertEqual(PaymentRequest.objects.count(), 1)

    def test_rejects_a_bad_phone_or_amount(self):
        self.assertEqual(self.ask(phone="12345").status_code, 400)
        self.assertEqual(self.ask(request_id="req_0000002", amount=0).status_code, 400)
        self.assertEqual(self.ask(request_id="req_0000003", amount=10_000_000).status_code, 400)

    def test_another_shop_cannot_see_or_reuse_the_request(self):
        self.ask()
        PaymentRequest.objects.update(shop=make_other_shop())

        self.assertEqual(self.poll().status_code, 404)
        self.assertEqual(self.ask().status_code, 404)

    def test_needs_sign_in(self):
        self.assertEqual(APIClient().post(URL, {}, format="json").status_code, 401)


def make_other_shop():
    from apps.accounts.models import User
    from apps.shops.models import Shop

    other = User.objects.create_user("0977000009", "pass", full_name="Other")
    return Shop.objects.create(owner=other, name="Other Shop", town="Ndola")
