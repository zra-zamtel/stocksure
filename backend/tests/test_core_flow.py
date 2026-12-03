import json
import uuid
from datetime import date
from unittest.mock import MagicMock, patch
from urllib.error import HTTPError

from django.core.cache import cache
from django.test import TestCase, override_settings
from django.utils import timezone

from apps.accounts.models import User
from apps.inventory.models import Item
from apps.ledger.models import LedgerEntry
from apps.notifications.models import Notification
from apps.sales.models import Sale
from apps.shops.models import Shop as LegacyShop
from apps.sync.models import Product as SyncProduct
from apps.sync.models import ProductVariant as SyncVariant
from apps.sync.models import Reconciliation as SyncReconciliation
from apps.sync.models import Sale as SyncSale
from apps.sync.models import Shop as SyncShop
from apps.sync.models import StockMovement as SyncMovement
from apps.sync.models import TaxPeriod as SyncTaxPeriod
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
        # Rate limits are counted per user id, which every test reuses.
        cache.clear()
        self.shop, self.owner, self.assistant = make_shop(mode="lite")
        self.oc = client_for(self.owner)
        give_ussd_pins(self.owner, self.assistant)

    def test_taxmate_only_answers_from_reviewed_content(self):
        ReviewedAnswer.objects.create(category="tpin", question="What is a TPIN?", keywords="tpin, taxpayer",
                                      answer_en="TPIN is...", is_reviewed=False)
        r = self.oc.post("/api/taxmate/ask/", {"question": "what is a tpin"}, format="json")
        self.assertFalse(r.data["answered"])
        self.assertEqual(
            r.data["answer"],
            "I do not have a reviewed answer for that yet. Please ask ZRA directly, or try one of the topics below.",
        )
        self.assertIn("AI service", r.data["data_notice"])
        self.assertIn("never sent", r.data["data_notice"])
        ReviewedAnswer.objects.update(is_reviewed=True)
        r = self.oc.post("/api/taxmate/ask/", {"question": "what is a tpin"}, format="json")
        self.assertTrue(r.data["answered"])
        self.assertEqual(r.data["answer"], "TPIN is...")
        self.assertIn("official_channel", r.data)

    def test_taxmate_answers_sales_from_this_shop_only_in_the_reply_text(self):
        now = timezone.now()
        sync_shop = SyncShop.objects.get(owner=self.owner)
        SyncSale.objects.create(id="this-shop-sale", shop=sync_shop, created_at=now, updated_at=now, total=12345)
        other_owner = User.objects.create_user("0977000033", "ownerpass", full_name="Other Owner")
        other_sync_shop = SyncShop.objects.create(
            id="other-owner-shop", owner=other_owner, name="Other shop", type="other", town="Lusaka",
            currency="ZMW", language="en", created_at=now, updated_at=now,
        )
        SyncSale.objects.create(id="other-shop-sale", shop=other_sync_shop, created_at=now, updated_at=now, total=90000)

        response = self.oc.post("/api/taxmate/ask/", {"question": "How are my sales this month?"}, format="json")

        self.assertEqual(response.status_code, 200, response.content)
        self.assertTrue(response.data["answered"])
        self.assertIn("K123.45 from 1 sale.", response.data["answer"])
        self.assertIn("K123.45 of that is not yet matched to a payment.", response.data["answer"])
        self.assertNotIn("900", response.data["answer"])
        self.assertEqual(response.data["shop_context"]["requested_stats"], ["sales"])
        self.assertFalse(response.data["generated"])
        self.assertFalse(response.data["understood_by_ai"])

    def test_an_answered_figures_question_offers_no_unrelated_topics(self):
        for question in ("What is a TPIN?", "What is turnover tax?"):
            ReviewedAnswer.objects.create(
                category="general", question=question, keywords="tpin turnover", answer_en="Reviewed.", is_reviewed=True,
            )
        now = timezone.now()
        SyncSale.objects.create(
            id="topics-sale", shop=SyncShop.objects.get(owner=self.owner), created_at=now, updated_at=now, total=4000,
        )
        answered = self.oc.post("/api/taxmate/ask/", {"question": "How are my sales this month?"}, format="json")
        self.assertTrue(answered.data["answered"])
        self.assertIn("K40.00", answered.data["answer"])
        self.assertNotIn("suggested_topics", answered.data)
        self.assertNotIn("related", answered.data)

        unanswered = self.oc.post("/api/taxmate/ask/", {"question": "Can I deduct my rent?"}, format="json")
        self.assertFalse(unanswered.data["answered"])
        self.assertEqual(
            {topic["question"] for topic in unanswered.data["suggested_topics"]},
            {"What is a TPIN?", "What is turnover tax?"},
        )

    @override_settings(TAXMATE_AI_API_KEY="test-key")
    def test_groq_only_reads_the_question_and_never_sees_shop_records(self):
        answer = ReviewedAnswer.objects.create(
            category="turnover", question="Who pays turnover tax?", keywords="turnover",
            answer_en="Reviewed turnover answer.", is_reviewed=True,
        )
        now = timezone.now()
        SyncSale.objects.create(
            id="groq-sale", shop=SyncShop.objects.get(owner=self.owner), created_at=now, updated_at=now, total=50000,
        )
        reading = {"kind": "guidance_and_facts", "answer_id": answer.id, "facts": ["sales"], "period": "this_month", "month": ""}
        with patch("apps.taxmate.ai.TaxMateReader.understand", return_value=reading) as understand:
            response = self.oc.post(
                "/api/taxmate/ask/",
                {"question": "Do I need to register?", "history": [{"role": "user", "content": "Earlier question"}]},
                format="json",
            )

        self.assertEqual(response.status_code, 200, response.content)
        self.assertTrue(response.data["understood_by_ai"])
        self.assertTrue(response.data["answer"].startswith("Reviewed turnover answer. Synced sales for "))
        self.assertIn("K500.00", response.data["answer"])
        sent = understand.call_args.kwargs
        self.assertEqual(set(sent), {"question", "history", "topics", "today"})
        self.assertEqual(sent["topics"], [{"id": answer.id, "question": "Who pays turnover tax?"}])
        self.assertEqual(sent["history"][0]["content"], "Earlier question")
        self.assertNotIn("500", json.dumps(sent, default=str))

    @override_settings(TAXMATE_AI_API_KEY="test-key")
    def test_a_follow_up_gets_last_months_figures_and_card(self):
        sync_shop = SyncShop.objects.get(owner=self.owner)
        today = timezone.localdate()
        last_month_day = date(today.year, today.month, 1) - timezone.timedelta(days=3)
        when = timezone.make_aware(timezone.datetime(last_month_day.year, last_month_day.month, last_month_day.day, 12))
        SyncSale.objects.create(id="last-month-sale", shop=sync_shop, created_at=when, updated_at=when, total=287000)
        reading = {"kind": "shop_facts", "answer_id": 0, "facts": ["sales"], "period": "last_month", "month": ""}
        with patch("apps.taxmate.ai.TaxMateReader.understand", return_value=reading):
            response = self.oc.post(
                "/api/taxmate/ask/",
                {"question": "What about last month?", "history": [{"role": "user", "content": "How are my sales?"}]},
                format="json",
            )
        self.assertEqual(
            response.data["answer"],
            f"Synced sales in {last_month_day:%B %Y}: K2,870.00 from 1 sale.",
        )
        self.assertEqual(response.data["shop_context"]["requested_stats"], ["sales"])

    @override_settings(TAXMATE_AI_API_KEY="test-key")
    def test_groq_cannot_pick_an_unknown_topic_or_figure(self):
        from apps.taxmate.ai import clean_reading

        cleaned = clean_reading(
            {"kind": "hack", "answer_id": 999, "facts": ["sales", "passwords"], "period": "named_month", "month": "nope"},
            {1, 2},
        )
        self.assertEqual(
            cleaned, {"kind": "unclear", "answer_id": None, "facts": ["sales"], "period": "this_month", "month": ""}
        )

    @override_settings(TAXMATE_AI_API_KEY="test-key")
    def test_an_off_topic_question_is_declined_without_model_text(self):
        reading = {"kind": "out_of_scope", "answer_id": 0, "facts": [], "period": "this_month", "month": ""}
        with patch("apps.taxmate.ai.TaxMateReader.understand", return_value=reading):
            response = self.oc.post("/api/taxmate/ask/", {"question": "What is the capital of France?"}, format="json")
        self.assertFalse(response.data["answered"])
        self.assertTrue(response.data["answer"].startswith("I can only help with your shop's records"))
        self.assertNotIn("shop_context", response.data)

    @override_settings(TAXMATE_AI_API_KEY="test-key")
    def test_a_groq_outage_falls_back_to_keyword_matching(self):
        ReviewedAnswer.objects.create(
            category="tpin", question="What is a TPIN?", keywords="tpin, taxpayer",
            answer_en="A TPIN identifies you to ZRA.", is_reviewed=True,
        )
        with patch("apps.taxmate.ai.TaxMateReader.understand", side_effect=RuntimeError("down")):
            response = self.oc.post("/api/taxmate/ask/", {"question": "what is a tpin"}, format="json")
        self.assertEqual(response.data["answer"], "A TPIN identifies you to ZRA.")
        self.assertFalse(response.data["understood_by_ai"])

    @override_settings(TAXMATE_AI_API_KEY="test-key")
    def test_nyanja_shows_reviewed_text_and_says_what_is_in_english(self):
        answer = ReviewedAnswer.objects.create(
            category="tpin", question="What is a TPIN?", keywords="tpin, taxpayer",
            answer_en="A TPIN identifies you to ZRA.", is_reviewed=True,
        )
        reading = {"kind": "guidance_and_facts", "answer_id": answer.id, "facts": ["sales"], "period": "this_month", "month": ""}
        with patch("apps.taxmate.ai.TaxMateReader.understand", return_value=reading):
            response = self.oc.post(
                "/api/taxmate/ask/", {"question": "TPIN ndi chiyani?", "language": "ny"}, format="json"
            )
        self.assertTrue(response.data["answer"].startswith("A TPIN identifies you to ZRA."))
        self.assertIn("has not been reviewed yet", response.data["language_note"])
        self.assertIn("Shop figures are shown in English", response.data["language_note"])

    def test_taxmate_fails_closed_if_shop_to_sync_mapping_becomes_ambiguous(self):
        from apps.taxmate.services import current_shop_context

        LegacyShop.objects.create(owner=self.owner, name="Second shop")
        self.assertFalse(current_shop_context(self.shop)["available"])

    def test_taxmate_does_not_show_stats_for_a_definition_question(self):
        response = self.oc.post(
            "/api/taxmate/ask/", {"question": "What does verified sales mean?"}, format="json"
        )
        self.assertEqual(response.status_code, 200, response.content)
        self.assertNotIn("shop_context", response.data)

    def test_taxmate_writes_stock_cash_and_tax_status_from_shop_records(self):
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
        answer = response.data["answer"]
        self.assertIn("Low or out of stock: Private item name: 1 left.", answer)
        self.assertIn("K125.00 in the drawer, K5.00 more than expected (K120.00).", answer)
        self.assertIn("is marked paid.", answer)

    @override_settings(TAXMATE_AI_API_KEY="test-key", TAXMATE_AI_MODEL="openai/gpt-oss-120b")
    @patch("apps.taxmate.ai.urlopen")
    def test_groq_reader_uses_structured_output_and_cleans_the_reading(self, urlopen_mock):
        from apps.taxmate.ai import TaxMateReader

        response = MagicMock()
        response.__enter__.return_value = response
        response.read.return_value = json.dumps({
            "choices": [{"message": {"content": json.dumps(
                {"kind": "shop_facts", "answer_id": 0, "facts": ["sales"], "period": "today", "month": ""}
            )}}]
        }).encode()
        urlopen_mock.return_value = response
        reading = TaxMateReader().understand(
            question="How are my sales today?", history=[], topics=[{"id": 1, "question": "What is a TPIN?"}],
            today=date(2026, 12, 3),
        )

        request = urlopen_mock.call_args.args[0]
        body = json.loads(request.data)
        self.assertEqual(request.full_url, "https://api.groq.com/openai/v1/chat/completions")
        self.assertEqual(body["model"], "openai/gpt-oss-120b")
        self.assertEqual(body["reasoning_effort"], "low")
        self.assertTrue(body["response_format"]["json_schema"]["strict"])
        self.assertEqual(reading, {"kind": "shop_facts", "answer_id": None, "facts": ["sales"], "period": "today", "month": ""})

    @override_settings(
        TAXMATE_AI_API_KEY="gateway-key", TAXMATE_AI_MODEL="anthropic/some-model",
        TAXMATE_AI_URL="https://ai-gateway.example/v1/chat/completions",
    )
    @patch("apps.taxmate.ai.urlopen")
    def test_reader_works_with_another_openai_compatible_provider(self, urlopen_mock):
        from apps.taxmate.ai import get_taxmate_reader

        response = MagicMock()
        response.__enter__.return_value = response
        response.read.return_value = json.dumps({
            "choices": [{"message": {"content": json.dumps(
                {"in_english": "Hi", "kind": "greeting", "answer_id": 0, "facts": [], "period": "this_month", "month": ""}
            )}}]
        }).encode()
        urlopen_mock.return_value = response
        reading = get_taxmate_reader().understand(question="Hi", history=[], topics=[], today=date(2026, 12, 3))

        request = urlopen_mock.call_args.args[0]
        body = json.loads(request.data)
        self.assertEqual(request.full_url, "https://ai-gateway.example/v1/chat/completions")
        self.assertEqual(request.get_header("Authorization"), "Bearer gateway-key")
        self.assertEqual(body["model"], "anthropic/some-model")
        self.assertNotIn("reasoning_effort", body)
        self.assertEqual(reading["kind"], "greeting")

    @override_settings(TAXMATE_AI_API_KEY="test-key", TAXMATE_AI_MODEL="openai/gpt-oss-120b")
    @patch("apps.taxmate.ai.urlopen", side_effect=HTTPError(
        "https://api.groq.com/openai/v1/chat/completions", 429, "rate limited", {}, None
    ))
    def test_groq_reader_falls_back_when_api_tier_is_rate_limited(self, _urlopen_mock):
        from apps.taxmate.ai import TaxMateReader

        with self.assertLogs("apps.taxmate.ai", level="WARNING") as captured:
            reading = TaxMateReader().understand(
                question="How are my sales?", history=[], topics=[], today=date(2026, 12, 3),
            )
        self.assertIsNone(reading)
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


class AddNyanjaAnswersTests(TestCase):
    def test_adds_nyanja_to_matching_answers_only_once(self):
        from io import StringIO

        from django.core.management import call_command

        tpin = ReviewedAnswer.objects.create(
            category="tpin", question="What is a TPIN?", keywords="tpin", answer_en="English.", is_reviewed=True,
            reviewed_by="English reviewer",
        )
        call_command("add_taxmate_nyanja", stdout=StringIO())
        tpin.refresh_from_db()
        self.assertTrue(tpin.answer_ny.startswith("TPIN imatanthauza"))
        self.assertEqual(tpin.answer_en, "English.")
        self.assertTrue(tpin.is_reviewed)
        self.assertEqual(tpin.reviewed_by, "English reviewer")

        out = StringIO()
        call_command("add_taxmate_nyanja", stdout=out)
        self.assertIn("0 Nyanja answer(s) updated.", out.getvalue())
