import uuid
import json
from datetime import date
from urllib.error import HTTPError
from unittest.mock import MagicMock, patch

from django.test import TestCase, override_settings
from django.utils import timezone

from apps.accounts.models import User
from apps.inventory.models import Item
from apps.ledger.models import LedgerEntry
from apps.notifications.models import Notification
from apps.sales.models import Sale
from apps.sync.models import Sale as SyncSale
from apps.sync.models import Shop as SyncShop
from apps.sync.models import Product as SyncProduct, ProductVariant as SyncVariant, StockMovement as SyncMovement
from apps.sync.models import Payment as SyncPayment, Reconciliation as SyncReconciliation, TaxPeriod as SyncTaxPeriod
from apps.shops.models import Shop as LegacyShop
from apps.tax.models import TaxRuleSet
from apps.taxmate.models import ReviewedAnswer

from .helpers import client_for, give_ussd_pins, make_shop


class CoreMatchTests(TestCase):
    def setUp(self):
        self.shop, self.owner, self.assistant = make_shop()
        self.oc, self.ac = client_for(self.owner), client_for(self.assistant)
        r = self.oc.post("/api/items/bulk/", {
            "name": "Sneaker", "color": "Black", "sizes": "40-42", "quantity_each": 3, "price": "450.00",
        }, format="json")
        assert r.status_code == 201, r.content
        self.item = Item.objects.get(shop=self.shop, size="41")

    def sell(self, client, method="cash", qty=1, **extra):
        body = {"payment_method": method, "lines": [{"item": self.item.id, "quantity": qty}], **extra}
        return client.post("/api/sales/", body, format="json")

    def test_sale_reduces_stock_and_creates_unverified_ledger_entry(self):
        r = self.sell(self.ac)
        self.assertEqual(r.status_code, 201, r.content)
        self.item.refresh_from_db()
        self.assertEqual(self.item.quantity, 2)
        entry = LedgerEntry.objects.get(sale_id=r.data["id"])
        self.assertEqual(entry.verification, "trader_reported")

    def test_client_id_makes_sales_idempotent(self):
        cid = str(uuid.uuid4())
        self.assertEqual(self.sell(self.ac, client_id=cid).status_code, 201)
        self.assertEqual(self.sell(self.ac, client_id=cid).status_code, 200)
        self.assertEqual(Sale.objects.count(), 1)
        self.item.refresh_from_db()
        self.assertEqual(self.item.quantity, 2)

    @override_settings(ALLOW_PAYMENT_SIMULATION=True)
    def test_mobile_money_matches_payment_and_verifies_entry(self):
        r = self.sell(self.ac, method="mobile_money", payment_reference="REF-1")
        self.assertEqual(Sale.objects.get(pk=r.data["id"]).match_status, "pending")
        p = self.oc.post(
            "/api/payments/simulate/", {"amount": "450.00", "reference": "REF-1"}, format="json"
        )
        self.assertEqual(p.status_code, 201, p.content)
        self.assertEqual(p.data["status"], "matched")
        self.assertEqual(LedgerEntry.objects.get(sale_id=r.data["id"]).verification, "verified")

    @override_settings(ALLOW_PAYMENT_SIMULATION=True)
    def test_payment_before_sale_also_matches(self):
        self.oc.post(
            "/api/payments/simulate/", {"amount": "450.00", "reference": "REF-2"}, format="json"
        )
        r = self.sell(self.ac, method="mobile_money", payment_reference="REF-2")
        self.assertEqual(r.data["match_status"], "matched")

    def test_daily_close_flags_gap_and_alerts_owner(self):
        self.sell(self.ac, qty=2)  # 900 cash expected
        r = self.ac.post("/api/daily-closes/", {"declared_cash": "700.00"}, format="json")
        self.assertEqual(r.status_code, 201, r.content)
        self.assertEqual(r.data["status"], "short")
        self.assertEqual(str(r.data["gap"]), "-200.00")
        self.assertTrue(Notification.objects.filter(shop=self.shop, kind="daily_gap").exists())
        self.assertEqual(LedgerEntry.objects.get(source="sale").verification, "trader_reported")

    def test_balanced_close_verifies_cash_and_locks_the_day(self):
        self.sell(self.ac)
        r = self.ac.post("/api/daily-closes/", {"declared_cash": "450.00"}, format="json")
        self.assertEqual(r.data["status"], "balanced")
        self.assertEqual(LedgerEntry.objects.get(source="sale").verification, "verified")
        self.assertEqual(self.sell(self.ac).status_code, 409)  # day is closed
        self.assertEqual(self.ac.delete(f"/api/daily-closes/{r.data['id']}/").status_code, 403)
        self.assertEqual(self.oc.delete(f"/api/daily-closes/{r.data['id']}/").status_code, 204)
        self.assertEqual(LedgerEntry.objects.get(source="sale").verification, "trader_reported")

    def test_stock_take_reports_exactly_what_is_missing(self):
        self.sell(self.ac)  # expected 2 after the sale
        t = self.oc.post("/api/stock-takes/", {}, format="json").data
        self.oc.post(f"/api/stock-takes/{t['id']}/count/", {"item_id": self.item.id, "counted_qty": 1}, format="json")
        rep = self.oc.get(f"/api/stock-takes/{t['id']}/report/").data
        self.assertEqual(rep["missing_units"], 1)
        self.assertEqual(rep["missing"][0]["item_id"], self.item.id)

    def test_void_restores_stock_and_assistant_cannot_void(self):
        r = self.sell(self.ac)
        self.assertEqual(self.ac.post(f"/api/sales/{r.data['id']}/void/", {"reason": "x"}, format="json").status_code, 403)
        self.assertEqual(self.oc.post(f"/api/sales/{r.data['id']}/void/", {"reason": "wrong item"}, format="json").status_code, 200)
        self.item.refresh_from_db()
        self.assertEqual(self.item.quantity, 3)

    def test_assistant_boundaries(self):
        self.assertEqual(self.ac.get("/api/ledger/").status_code, 403)
        self.assertEqual(self.ac.get("/api/taxpot/wallet/").status_code, 403)
        self.assertEqual(self.ac.post("/api/items/", {"name": "x", "price": "1"}, format="json").status_code, 403)
        # assistants do not see cost price
        self.assertNotIn("cost_price", self.ac.get("/api/items/").data["results"][0])

    def test_unknown_shop_header_is_rejected(self):
        c = client_for(self.assistant)
        self.assertEqual(c.get("/api/items/", HTTP_X_SHOP_ID="9999").status_code, 403)


class TaxTests(TestCase):
    def setUp(self):
        self.shop, self.owner, self.assistant = make_shop(mode="lite")
        self.oc = client_for(self.owner)
        self.ac = client_for(self.assistant)
        self.ac.post("/api/sales/", {"payment_method": "cash", "amount": "1000.00"}, format="json")
        self.sync_shop = SyncShop.objects.get(owner=self.owner)
        now = timezone.now()
        SyncSale.objects.create(
            id="tax_sale_1",
            shop=self.sync_shop,
            recorded_by=self.owner,
            subtotal=100000,
            discount_total=0,
            total=100000,
            status="active",
            reconcile_status="unresolved",
            created_at=now,
            updated_at=now,
        )

    def month(self):
        return date.today().strftime("%Y-%m")

    def test_no_rules_means_no_estimate(self):
        r = self.oc.post("/api/tax/estimates/", {"month": self.month()}, format="json")
        self.assertEqual(r.status_code, 400)

    def test_estimate_uses_versioned_rules_and_shows_assumptions(self):
        TaxRuleSet.objects.create(name="Test rules", version=1, rate_percent="5", effective_from=date(2020, 1, 1))
        r = self.oc.post("/api/tax/estimates/", {"month": self.month()}, format="json")
        self.assertEqual(r.status_code, 201, r.content)
        self.assertEqual(str(r.data["estimated_tax"]), "50.00")
        self.assertTrue(r.data["assumptions"])
        self.assertTrue(any("not been validated" in w for w in r.data["warnings"]))
        self.assertIn("not an official", r.data["disclaimer"])

    def test_estimate_can_exclude_unverified_income(self):
        TaxRuleSet.objects.create(name="Test rules", version=1, rate_percent="5", effective_from=date(2020, 1, 1))
        r = self.oc.get(f"/api/tax/estimates/preview/?month={self.month()}&include_unverified=false")
        self.assertEqual(str(r.data["estimated_tax"]), "0.00")
        r = self.oc.get(f"/api/tax/estimates/preview/?month={self.month()}")
        self.assertEqual(str(r.data["estimated_tax"]), "50.00")

    def test_income_tax_applies_at_the_yearly_threshold(self):
        TaxRuleSet.objects.create(
            name="Test rules",
            version=1,
            rate_percent="5",
            annual_turnover_threshold="5000000",
            effective_from=date(2020, 1, 1),
        )
        now = timezone.now()
        SyncSale.objects.create(
            id="tax_sale_big",
            shop=self.sync_shop,
            recorded_by=self.owner,
            subtotal=499900000,
            discount_total=0,
            total=499900000,
            status="active",
            reconcile_status="unresolved",
            created_at=now,
            updated_at=now,
        )

        r = self.oc.post("/api/tax/estimates/", {"month": self.month()}, format="json")

        self.assertEqual(r.status_code, 201, r.content)
        self.assertTrue(r.data["income_tax"])
        self.assertEqual(str(r.data["estimated_tax"]), "0.00")
        self.assertEqual(str(r.data["year_to_date_turnover"]), "5000000.00")

    def test_taxpot_target_suggestion_and_contribution(self):
        TaxRuleSet.objects.create(name="Test rules", version=1, rate_percent="5", effective_from=date(2020, 1, 1))
        est = self.oc.post("/api/tax/estimates/", {"month": self.month()}, format="json").data
        due = date.today().replace(year=date.today().year + 1).isoformat()
        t = self.oc.post("/api/taxpot/targets/from-estimate/", {"estimate_id": est["id"], "due_date": due, "approach": "monthly"}, format="json")
        self.assertEqual(t.status_code, 201, t.content)
        s = self.oc.get(f"/api/taxpot/targets/{t.data['id']}/suggestion/").data
        self.assertIsNotNone(s["amount"])
        c = self.oc.post(f"/api/taxpot/targets/{t.data['id']}/contribute/", {"amount": "10.00", "source": "voluntary"}, format="json")
        self.assertEqual(c.status_code, 201, c.content)
        self.assertEqual(str(self.oc.get("/api/taxpot/wallet/").data["balance"]), "10.00")
        self.assertEqual(self.oc.post(f"/api/taxpot/targets/{t.data['id']}/simulate-payment/", {"amount": "999"}, format="json").status_code, 400)


@override_settings(USSD_SHARED_SECRET="gateway-secret")
class TaxMateAndUssdTests(TestCase):
    def setUp(self):
        self.shop, self.owner, self.assistant = make_shop(mode="lite")
        self.oc = client_for(self.owner)
        give_ussd_pins(self.owner, self.assistant)

    def test_taxmate_requires_an_authenticated_shop_owner(self):
        from rest_framework.test import APIClient

        anonymous = APIClient().post(
            "/api/taxmate/ask/", {"question": "How are my sales?"}, format="json"
        )
        self.assertEqual(anonymous.status_code, 401)

        assistant = client_for(self.assistant).post(
            "/api/taxmate/ask/", {"question": "How are my sales?"}, format="json"
        )
        self.assertEqual(assistant.status_code, 403)

    def test_taxmate_only_answers_from_reviewed_content(self):
        ReviewedAnswer.objects.create(category="tpin", question="What is a TPIN?", keywords="tpin, taxpayer",
                                      answer_en="TPIN is...", is_reviewed=False)
        r = self.oc.post("/api/taxmate/ask/", {"question": "what is a tpin"}, format="json")
        self.assertFalse(r.data["answered"])
        self.assertEqual(
            r.data["answer"],
            "I can help with synced sales and reviewed tax topics. Try rephrasing your question around one of those.",
        )
        self.assertIn("Groq", r.data["data_notice"])
        ReviewedAnswer.objects.update(is_reviewed=True)
        r = self.oc.post("/api/taxmate/ask/", {"question": "what is a tpin"}, format="json")
        self.assertTrue(r.data["answered"])
        self.assertIn("official_channel", r.data)

    @override_settings(GROQ_API_KEY="test-key")
    @patch("apps.taxmate.ai.GroqTaxMateWriter.write", return_value="Your synced sales are looking steady.")
    def test_taxmate_uses_only_this_shop_synced_sales_as_grounding(self, write):
        now = timezone.now()
        sync_shop = SyncShop.objects.get(owner=self.owner)
        SyncSale.objects.create(id="this-shop-sale", shop=sync_shop, created_at=now, updated_at=now, total=12345)
        other_owner = User.objects.create_user("0977000033", "ownerpass", full_name="Other Owner")
        other_sync_shop = SyncShop.objects.create(
            id="other-owner-shop", owner=other_owner, name="Other shop", type="other", town="Lusaka",
            currency="ZMW", language="en", created_at=now, updated_at=now,
        )
        SyncSale.objects.create(id="other-shop-sale", shop=other_sync_shop, created_at=now, updated_at=now, total=90000)

        response = self.oc.post(
            "/api/taxmate/ask/",
            {"question": "How are my sales this month?", "history": [{"role": "user", "content": "Earlier question"}]},
            format="json",
        )

        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.data["answer"], "Your synced sales are looking steady.")
        self.assertEqual(response.data["shop_context"]["sales_counted_for_estimate_zmw"], "123.45")
        self.assertTrue(response.data["generated"])
        self.assertEqual(write.call_args.kwargs["history"][0]["content"], "Earlier question")
        self.assertEqual(write.call_args.kwargs["shop_context"]["sales_counted_for_estimate_zmw"], "123.45")

    @override_settings(GROQ_API_KEY="test-key")
    @patch("apps.taxmate.ai.GroqTaxMateWriter.write", return_value="I can help you get ready; confirm current tax details with ZRA.")
    def test_taxmate_sends_relevant_tax_data_to_groq_without_auto_showing_stats(self, write):
        response = self.oc.post(
            "/api/taxmate/ask/",
            {"question": "How can I prepare for an upcoming tax payment?"},
            format="json",
        )

        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(
            response.data["answer"],
            "I can help you get ready; confirm current tax details with ZRA.",
        )
        self.assertTrue(response.data["generated"])
        self.assertFalse(response.data["answered"])
        self.assertIsNone(write.call_args.kwargs["reviewed_guidance"])
        self.assertTrue(write.call_args.kwargs["shop_context"]["available"])
        self.assertEqual(write.call_args.kwargs["shop_context"]["requested_stats"], ["tax_paid", "tax_estimate"])
        self.assertNotIn("shop_context", response.data)

    @override_settings(GROQ_API_KEY="test-key")
    @patch("apps.taxmate.ai.GroqTaxMateWriter.write")
    def test_taxmate_does_not_generate_unreviewed_nyanja_translation(self, write):
        ReviewedAnswer.objects.create(
            category="tpin", question="What is a TPIN?", keywords="tpin, taxpayer",
            answer_en="A TPIN identifies you to ZRA.", is_reviewed=True,
        )
        response = self.oc.post(
            "/api/taxmate/ask/", {"question": "what is a tpin", "language": "ny"}, format="json"
        )
        self.assertEqual(response.data["answer"], "A TPIN identifies you to ZRA.")
        self.assertIn("shown in English", response.data["language_note"])
        write.assert_not_called()

    def test_taxmate_fails_closed_if_shop_to_sync_mapping_becomes_ambiguous(self):
        from apps.taxmate.services import current_shop_context

        LegacyShop.objects.create(owner=self.owner, name="Second shop")
        self.assertFalse(current_shop_context(self.shop)["available"])

    @override_settings(GROQ_API_KEY="test-key")
    @patch("apps.taxmate.ai.GroqTaxMateWriter.write", return_value="Verified sales are records matched to confirmed payments.")
    def test_taxmate_does_not_show_or_send_stats_for_a_definition_question(self, write):
        response = self.oc.post(
            "/api/taxmate/ask/", {"question": "What does verified sales mean?"}, format="json"
        )
        self.assertEqual(response.status_code, 200, response.content)
        self.assertNotIn("shop_context", response.data)
        self.assertEqual(write.call_args.kwargs["shop_context"], {"available": False})

    @override_settings(GROQ_API_KEY="test-key")
    @patch("apps.taxmate.ai.GroqTaxMateWriter.write", return_value="Your sales have been steady lately.")
    def test_taxmate_uses_sales_context_for_feedback_without_showing_numeric_stats(self, write):
        now = timezone.now()
        sync_shop = SyncShop.objects.get(owner=self.owner)
        SyncSale.objects.create(
            id="feedback-sale", shop=sync_shop, created_at=now, updated_at=now, total=12345,
        )

        response = self.oc.post(
            "/api/taxmate/ask/", {"question": "Give me feedback on my sales"}, format="json"
        )

        self.assertEqual(response.status_code, 200, response.content)
        self.assertNotIn("shop_context", response.data)
        self.assertEqual(write.call_args.kwargs["shop_context"]["sales_counted_for_estimate_zmw"], "123.45")

    @override_settings(GROQ_API_KEY="test-key")
    @patch("apps.taxmate.ai.GroqTaxMateWriter.write", return_value="Sales were quieter last month.")
    def test_taxmate_keeps_sales_context_for_a_clear_follow_up(self, write):
        now = timezone.now()
        sync_shop = SyncShop.objects.get(owner=self.owner)
        SyncSale.objects.create(
            id="followup-sale", shop=sync_shop, created_at=now, updated_at=now, total=12345,
        )

        response = self.oc.post(
            "/api/taxmate/ask/",
            {
                "question": "How about last month?",
                "history": [{"role": "user", "content": "Give me feedback on my sales"}],
            },
            format="json",
        )

        self.assertEqual(response.status_code, 200, response.content)
        self.assertNotIn("shop_context", response.data)
        self.assertEqual(write.call_args.kwargs["shop_context"]["sales_counted_for_estimate_zmw"], "123.45")

    @override_settings(GROQ_API_KEY="test-key")
    @patch("apps.taxmate.ai.GroqTaxMateWriter.write", return_value="Your stock and records are ready to review.")
    def test_taxmate_supplies_shop_scoped_stock_cash_and_tax_summaries(self, write):
        now = timezone.now()
        sync_shop = SyncShop.objects.get(owner=self.owner)
        product = SyncProduct.objects.create(
            id="taxmate-product", shop=sync_shop, name="Private item name", created_at=now, updated_at=now,
        )
        variant = SyncVariant.objects.create(
            id="taxmate-variant", shop=sync_shop, product=product, low_stock_level=2,
            created_at=now, updated_at=now,
        )
        SyncMovement.objects.create(
            id="taxmate-stock", shop=sync_shop, variant=variant, quantity_change=1,
            reason="opening", created_at=now, updated_at=now,
        )
        SyncReconciliation.objects.create(
            id="taxmate-close", shop=sync_shop, day=timezone.localdate(), counted_cash=12500,
            expected_cash=12000, opening_float=5000, status="closed", created_at=now, updated_at=now,
        )
        SyncTaxPeriod.objects.create(
            id="taxmate-period", shop=sync_shop, starts_on=date(timezone.localdate().year, timezone.localdate().month, 1),
            ends_on=timezone.localdate(), due_on=timezone.localdate(), paid=True,
            turnover=10000, estimated_tax=500, rate_used="0.05", created_at=now, updated_at=now,
        )

        response = self.oc.post("/api/taxmate/ask/", {"question": "Show my stock levels and cash count. Was tax paid this month?"}, format="json")

        self.assertEqual(response.status_code, 200, response.content)
        facts = response.data["shop_context"]
        self.assertEqual(facts["requested_stats"], ["stock", "cash", "tax_paid"])
        self.assertEqual(facts["stock"]["units_on_hand"], 1)
        self.assertEqual(facts["cash_closes"][0]["variance_zmw"], "5.00")
        self.assertTrue(facts["tax_periods"][0]["paid"])
        serialized_facts = json.dumps(write.call_args.kwargs["shop_context"])
        self.assertIn("Private item name", serialized_facts)

    @override_settings(GROQ_API_KEY="test-key", TAXMATE_GROQ_MODEL="openai/gpt-oss-120b")
    @patch("apps.taxmate.ai.urlopen")
    def test_groq_writer_uses_chat_completions_api_and_parses_structured_reply(self, urlopen_mock):
        from apps.taxmate.ai import GroqTaxMateWriter

        response = MagicMock()
        response.__enter__.return_value = response
        response.read.return_value = json.dumps({
            "choices": [{"message": {"content": '{"answer":"I can help you understand your sales."}'}}]
        }).encode()
        urlopen_mock.return_value = response
        answer = GroqTaxMateWriter().write(
            question="How are my sales?", language="en", history=[], reviewed_guidance=None,
            shop_context={"available": True, "sales_counted_for_estimate_zmw": "150.00"},
        )

        request = urlopen_mock.call_args.args[0]
        body = json.loads(request.data)
        self.assertEqual(request.full_url, "https://api.groq.com/openai/v1/chat/completions")
        self.assertEqual(request.get_header("User-agent"), "StockSure-TaxMate/1.0")
        self.assertEqual(body["model"], "openai/gpt-oss-120b")
        self.assertEqual(body["response_format"]["type"], "json_schema")
        self.assertTrue(body["response_format"]["json_schema"]["strict"])
        self.assertEqual(answer, "I can help you understand your sales.")

    @override_settings(GROQ_API_KEY="test-key", TAXMATE_GROQ_MODEL="openai/gpt-oss-120b")
    @patch("apps.taxmate.ai.urlopen", side_effect=HTTPError(
        "https://api.groq.com/openai/v1/chat/completions", 429, "rate limited", {}, None
    ))
    def test_groq_writer_falls_back_when_api_tier_is_rate_limited(self, _urlopen_mock):
        from apps.taxmate.ai import GroqTaxMateWriter

        with self.assertLogs("apps.taxmate.ai", level="WARNING") as captured:
            answer = GroqTaxMateWriter().write(
                question="How are my sales?", language="en", history=[], reviewed_guidance=None,
                shop_context={"available": True, "sales_counted_for_estimate_zmw": "150.00"},
            )
        self.assertIsNone(answer)
        self.assertTrue(any("HTTP 429" in message for message in captured.output))
        self.assertFalse(any("test-key" in message for message in captured.output))

    def ussd(self, phone, text):
        from rest_framework.test import APIClient
        return APIClient().post(
            "/api/ussd/",
            {"phoneNumber": phone, "text": text},
            format="json",
            HTTP_X_USSD_SECRET="gateway-secret",
        ).content.decode()

    def test_ussd_menu_sale_and_summary(self):
        self.assertTrue(self.ussd("0977000001", "").startswith("CON"))
        self.assertTrue(self.ussd("0977000001", "4821*2").startswith("CON Check stock"))
        self.assertTrue(self.ussd("0977000001", "4821*1*150*1").startswith("END Only staff record sales"))
        self.assertTrue(self.ussd("0977000002", "4821*1*150*1").startswith("END Sale of K150.00"))
        self.assertIn("K150.00", self.ussd("0977000001", "4821*3"))
        self.assertTrue(self.ussd("0977000002", "4821*5").startswith("END This option is for the shop owner"))
        self.assertEqual(self.ussd("0977000002", "4821*4"), "END No payment requests yet.")
        self.assertTrue(self.ussd("0977000002", "4821*2").startswith("CON Check stock"))

    def test_ussd_sends_unknown_numbers_to_the_app(self):
        self.assertIn("no StockSure account", self.ussd("0977999999", ""))
        self.assertIn("no StockSure account", self.ussd("0977999999", "1*Mary Boutique*4321"))
        self.assertFalse(User.objects.filter(phone="260977999999").exists())
