"""Money out, the day close and answered items, as the phone syncs them."""
from datetime import date
from decimal import Decimal
from importlib import import_module

from django.apps import apps as registry
from django.core.cache import cache
from django.utils import timezone

from apps.ledger.models import LedgerEntry
from apps.reconciliation.services import compute_day
from apps.shops.models import Shop as DomainShop
from apps.sync.models import (
    Expense,
    MoneyMovement,
    Reconciliation,
    ReconciliationItem,
    Sale,
    Shop,
)
from apps.trading_record.services import summarise
from apps.ussd.sales import record_sale as record_ussd_sale

from .test_sync import NOW, SyncBase, auth, sale_payload

DAY = "2026-11-18"
LATER = "2026-11-18T15:00:00Z"


def expense_payload(**extra):
    return {
        "id": "exp_1",
        "category": "transport",
        "amount": 5000,
        "paidFrom": "cash",
        "provider": None,
        "note": "bus",
        "spentAt": "2026-11-18T09:00:00Z",
        "status": "pending",
        "reviewedBy": None,
        "reviewedAt": None,
        "createdBy": "staff_phone_1",
        "createdByName": "Given",
        "createdAt": NOW,
        "updatedAt": NOW,
        **extra,
    }


def drawing_payload(**extra):
    return {
        "id": "mv_own_1",
        "kind": "owner_drawing",
        "amount": 2000,
        "note": None,
        "at": "2026-11-18T10:00:00Z",
        "createdBy": "owner_phone_1",
        "createdAt": NOW,
        "updatedAt": NOW,
        **extra,
    }


def count_payload(**extra):
    return {
        "id": "rec_shop_1_" + DAY,
        "day": DAY,
        "openingFloat": 0,
        "countedCash": 38000,
        "note": "",
        "createdAt": LATER,
        "updatedAt": LATER,
        **extra,
    }


class MoneyDayBase(SyncBase):
    def setUp(self):
        super().setUp()
        cache.clear()
        self.push_schema()
        # The staff member's phone knows them by the id it made when adding them.
        self.staff.client_id = "staff_phone_1"
        self.staff.save(update_fields=["client_id"])

    def accept(self, *changes, user=None):
        response = self.push(list(changes), user=user or self.owner)
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()["rejected"], [])

    def reject(self, change, user=None):
        response = self.push([change], user=user or self.staff)
        self.assertEqual(len(response.json()["rejected"]), 1, response.content)
        return response.json()["rejected"][0]["reason"]

    def pull(self, user):
        response = self.client.get("/api/v1/sync/pull?cursor=0", **auth(user))
        self.assertEqual(response.status_code, 200, response.content)
        return response.json()["changes"]


class ExpenseSyncTests(MoneyDayBase):
    def test_staff_send_a_claim_and_the_owner_decides_it(self):
        self.accept(self.change("q_exp", "expense", "exp_1", expense_payload()), user=self.staff)
        self.assertEqual(Expense.objects.get().status, "pending")
        self.assertFalse(LedgerEntry.objects.exists())

        approved = expense_payload(status="approved", reviewedBy="owner_phone_1", reviewedAt=LATER)
        self.accept(self.change("q_review", "expense", "exp_1", approved, "update"))
        row = Expense.objects.get()
        self.assertEqual((row.status, row.reviewed_by), ("approved", "owner_phone_1"))

        entry = LedgerEntry.objects.get()
        self.assertEqual(
            (entry.entry_type, entry.category, entry.amount, entry.source, entry.verification),
            ("expense", "transport", Decimal("50.00"), "manual", "trader_reported"),
        )
        self.assertEqual(entry.entry_date, date(2026, 11, 18))

    def test_a_rejected_claim_leaves_the_ledger(self):
        self.accept(self.change("q_exp", "expense", "exp_1", expense_payload(status="approved")))
        self.assertEqual(LedgerEntry.objects.count(), 1)
        self.accept(self.change("q_no", "expense", "exp_1", expense_payload(status="rejected"), "update"))
        self.assertFalse(LedgerEntry.objects.exists())

    def test_the_monthly_statement_and_csv_include_approved_phone_expenses(self):
        self.accept(
            self.change("q_a", "expense", "exp_1", expense_payload(status="approved", category="airtime")),
            self.change("q_p", "expense", "exp_2", expense_payload(id="exp_2", amount=999)),
        )
        url = "/api/ledger/monthly-statement/?month=2026-11"
        statement = self.client.get(url, **auth(self.owner)).json()
        self.assertEqual(Decimal(str(statement["totals"]["expenses"])), Decimal("50.00"))
        self.assertEqual([row["category"] for row in statement["expenses_by_category"]], ["utilities"])
        csv = self.client.get(url + "&export=csv", **auth(self.owner)).content.decode()
        self.assertIn("utilities,50.00", csv)

        entry = LedgerEntry.objects.get()
        response = self.client.delete(f"/api/ledger/{entry.id}/", **auth(self.owner))
        self.assertEqual(response.status_code, 409, response.content)

    def test_bad_rows_are_rejected(self):
        for index, bad in enumerate(
            ({"category": "bank"}, {"amount": 0}, {"paidFrom": "bank"}, {"createdBy": ""})
        ):
            self.reject(
                self.change(f"q_bad{index}", "expense", "exp_1", expense_payload(**bad)), user=self.owner
            )
        self.assertFalse(Expense.objects.exists())

    def test_staff_cannot_approve_change_or_take_money(self):
        self.reject(self.change("q_ok", "expense", "exp_1", expense_payload(status="approved")))
        self.reject(
            self.change("q_by", "expense", "exp_1", expense_payload(reviewedBy="staff_phone_1"))
        )
        self.reject(self.change("q_mv", "money_movement", "mv_own_1", drawing_payload()))
        self.reject(
            self.change(
                "q_item",
                "reconciliation_item",
                "ri_pay_1",
                {"id": "ri_pay_1", "kind": "sale_no_payment", "refId": "pay_1", "day": DAY, "status": "resolved"},
            )
        )
        self.accept(self.change("q_exp", "expense", "exp_1", expense_payload()), user=self.staff)
        self.reject(self.change("q_again", "expense", "exp_1", expense_payload(amount=1), "update"))
        # The change's id is not trusted over the row's own.
        self.reject(self.change("q_swap", "expense", "exp_other", expense_payload(amount=1)))
        self.assertEqual(Expense.objects.get().amount, 5000)
        self.assertFalse(MoneyMovement.objects.exists())
        self.assertFalse(ReconciliationItem.objects.exists())

    def test_staff_pull_only_their_own_expenses(self):
        self.accept(
            self.change("q_mine", "expense", "exp_1", expense_payload()),
            self.change("q_theirs", "expense", "exp_2", expense_payload(id="exp_2", createdBy="owner_phone_1")),
            self.change("q_mv", "money_movement", "mv_own_1", drawing_payload()),
        )
        entities = [(c["entity"], c["entityId"]) for c in self.pull(self.staff)]
        self.assertIn(("expense", "exp_1"), entities)
        self.assertNotIn(("expense", "exp_2"), entities)
        self.assertNotIn(("money_movement", "mv_own_1"), entities)

        owner = [(c["entity"], c["entityId"]) for c in self.pull(self.owner)]
        self.assertIn(("expense", "exp_2"), owner)
        self.assertIn(("money_movement", "mv_own_1"), owner)


class LedgerSaleTests(MoneyDayBase):
    """Phone sales reach the web ledger, so its statement is not spending alone."""

    URL = "/api/ledger/monthly-statement/?month=2026-11"

    def sell(self):
        self.accept(self.change("q_sale", "sale", "sale_1", sale_payload()), user=self.staff)

    def totals(self):
        totals = self.client.get(self.URL, **auth(self.owner)).json()["totals"]
        return {key: Decimal(str(totals[key])) for key in ("income", "expenses", "net", "verified_income")}

    def test_a_phone_sale_is_income_beside_the_phone_expenses(self):
        self.sell()
        self.accept(self.change("q_exp", "expense", "exp_1", expense_payload(status="approved")))
        self.assertEqual(
            self.totals(),
            {"income": Decimal(450), "expenses": Decimal(50), "net": Decimal(400), "verified_income": Decimal(0)},
        )
        entry = LedgerEntry.objects.get(entry_type="income")
        self.assertEqual(
            (entry.category, entry.source, entry.verification, entry.phone_sale_id, entry.entry_date),
            ("sales", "sale", "trader_reported", "sale_1", date(2026, 11, 18)),
        )
        response = self.client.delete(f"/api/ledger/{entry.id}/", **auth(self.owner))
        self.assertEqual(response.status_code, 409, response.content)

    def test_later_changes_keep_one_line_and_a_void_takes_it_out(self):
        self.sell()
        matched = {"sale": {"id": "sale_1", "reconcileStatus": "matched", "updatedAt": LATER}}
        self.accept(self.change("q_match", "sale", "sale_1", matched, "update"))
        self.assertEqual(LedgerEntry.objects.count(), 1)

        void = {"sale": {"id": "sale_1", "status": "void", "voidReason": "Wrong item", "updatedAt": LATER}}
        self.accept(self.change("q_void", "sale", "sale_1", void, "update"))
        self.assertTrue(LedgerEntry.objects.get().is_void)
        self.assertEqual(self.totals()["income"], Decimal(0))

    def test_a_refused_sale_leaves_no_line(self):
        bad = sale_payload()
        bad["sale"]["total"] = 1
        self.reject(self.change("q_bad", "sale", "sale_1", bad))
        self.assertFalse(LedgerEntry.objects.exists())

    def test_a_ussd_sale_is_income_too(self):
        phone_shop = Shop.objects.get(id="shop_1")
        record_ussd_sale(phone_shop, self.staff, 2500, "cash")
        entry = LedgerEntry.objects.get()
        self.assertEqual((entry.amount, entry.entry_type), (Decimal("25.00"), "income"))

    def test_sales_synced_before_are_copied_once_without_the_seeded_duplicates(self):
        self.sell()
        LedgerEntry.objects.all().delete()
        phone_shop = Shop.objects.get(id="shop_1")
        for sale_id, status in (("demo-sale-9", "active"), ("sale_void", "void")):
            Sale.objects.create(
                id=sale_id,
                shop=phone_shop,
                subtotal=700,
                total=700,
                status=status,
                created_at=timezone.now(),
                updated_at=timezone.now(),
            )
        backfill = import_module("apps.ledger.migrations.0004_copy_phone_sales")
        backfill.copy_phone_sales(registry, None)
        backfill.copy_phone_sales(registry, None)
        self.assertEqual(list(LedgerEntry.objects.values_list("phone_sale_id", "amount")), [("sale_1", Decimal(450))])


class DayCloseSyncTests(MoneyDayBase):
    def sell_and_spend(self):
        """K450 cash sold, K50 spent in cash, K30 by mobile money, K20 taken."""
        self.accept(self.change("q_sale", "sale", "sale_1", sale_payload()), user=self.staff)
        self.accept(
            self.change("q_cash", "expense", "exp_1", expense_payload()),
            self.change(
                "q_momo", "expense", "exp_2", expense_payload(id="exp_2", amount=3000, paidFrom="mobile_money")
            ),
            self.change("q_mv", "money_movement", "mv_own_1", drawing_payload()),
        )

    def test_a_staff_count_is_judged_after_cash_paid_out(self):
        self.sell_and_spend()
        self.accept(
            self.change("q_count", "reconciliation", "rec_shop_1_" + DAY, count_payload(countedBy="staff_phone_1")),
            user=self.staff,
        )
        row = Reconciliation.objects.get()
        self.assertEqual((row.expected_cash, row.counted_by), (45000 - 5000 - 2000, "staff_phone_1"))
        self.assertEqual(row.status, "open")

    def test_expected_cash_can_be_below_zero(self):
        self.accept(self.change("q_exp", "expense", "exp_1", expense_payload()))
        self.accept(
            self.change("q_count", "reconciliation", "rec_shop_1_" + DAY, count_payload(countedCash=0)),
            user=self.staff,
        )
        self.assertEqual(Reconciliation.objects.get().expected_cash, -5000)

    def test_the_owner_closes_and_reopens_a_day_and_staff_cannot(self):
        closed = count_payload(
            expectedCash=-100,
            countedCash=0,
            status="closed",
            closedAt=LATER,
            closedBy="owner_phone_1",
            countedBy="staff_phone_1",
            tolerance=100,
        )
        self.reject(self.change("q_staff", "reconciliation", closed["id"], closed, "update"))
        self.accept(self.change("q_close", "reconciliation", closed["id"], closed, "update"))
        row = Reconciliation.objects.get()
        self.assertEqual(
            (row.status, row.closed_by, row.counted_by, row.tolerance, row.expected_cash),
            ("closed", "owner_phone_1", "staff_phone_1", 100, -100),
        )
        self.assertIsNotNone(row.closed_at)

        reopened = {**closed, "status": "open", "closedAt": None, "closedBy": None}
        self.accept(self.change("q_open", "reconciliation", closed["id"], reopened, "update"))
        row.refresh_from_db()
        self.assertEqual((row.status, row.closed_at, row.closed_by), ("open", None, ""))

    def test_an_answer_is_stored_and_replaced(self):
        item = {
            "id": "ri_pay_1",
            "kind": "sale_no_payment",
            "refId": "pay_1",
            "day": DAY,
            "status": "accepted",
            "reason": "wrong_number",
            "note": None,
            "resolvedBy": "owner_phone_1",
            "resolvedAt": LATER,
            "createdAt": NOW,
            "updatedAt": NOW,
        }
        self.accept(self.change("q_item", "reconciliation_item", "ri_pay_1", item))
        reopened = {**item, "status": "open", "resolvedBy": None, "resolvedAt": None}
        self.accept(self.change("q_back", "reconciliation_item", "ri_pay_1", reopened, "update"))
        row = ReconciliationItem.objects.get()
        self.assertEqual((row.status, row.reason, row.resolved_by, row.resolved_at), ("open", "wrong_number", "", None))

    def test_a_balanced_close_with_cash_paid_out_counts_in_the_trading_record(self):
        self.sell_and_spend()
        self.accept(
            self.change("q_count", "reconciliation", "rec_shop_1_" + DAY, count_payload(countedCash=38000)),
            user=self.staff,
        )
        record = summarise(Reconciliation.objects.get().shop, date(2026, 11, 1), date(2026, 11, 30))
        self.assertEqual(record["cash_closes"]["days_balanced"], 1)
        self.assertEqual(record["totals"]["cash_balanced_close"], 45000)

    def test_the_till_preview_takes_off_cash_paid_out(self):
        self.sell_and_spend()
        # This preview reads the web shop's own sales (none here), so only the
        # K70 that left the drawer shows.
        domain = DomainShop.objects.get(owner=self.owner)
        self.assertEqual(compute_day(domain, date(2026, 11, 18))["expected_cash"], Decimal(-70))
