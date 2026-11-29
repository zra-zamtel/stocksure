"""Ledger rules.

A sale-derived entry starts as ``trader_reported`` and is upgraded to ``verified`` only when the
money side is independently confirmed:
  * mobile money -> the sale matched a real (or simulated) Zamtel payment
  * cash         -> the day was closed with no gap (within the shop's tolerance)
Anything typed in by hand is always ``trader_reported``.
"""
from decimal import Decimal

from django.utils import timezone

from apps.shops.models import Shop

from .models import LedgerEntry

V = LedgerEntry.Verification
C = LedgerEntry.Category

# The phone's six picture tiles, in ledger categories.
PHONE_CATEGORIES = {
    "stock": C.STOCK_PURCHASE,
    "rent": C.RENT,
    "transport": C.TRANSPORT,
    "wages": C.SALARIES,
    "airtime": C.UTILITIES,
    "other": C.OTHER_EXPENSE,
}


def _web_shop(owner):
    """The shop the web ledger belongs to, for an owner of a phone shop."""
    return Shop.objects.filter(owner=owner).order_by("id").first()


def mirror_phone_sale(sale):
    """Keep one income line for each sale in the phone's store (from the app or
    USSD), so the monthly statement shows what a phone-only shop sold, not just
    what it spent. A voided sale's line is voided with it. The line stays
    trader-reported: the Trading Record is where a sale's evidence is judged."""
    shop = _web_shop(sale.shop.owner)
    if shop is None or sale.total <= 0:
        LedgerEntry.objects.filter(phone_sale=sale).delete()
        return
    LedgerEntry.objects.update_or_create(
        phone_sale=sale,
        defaults={
            "shop": shop,
            "entry_type": LedgerEntry.Type.INCOME,
            "category": C.SALES,
            "amount": Decimal(sale.total) / 100,
            "description": "Sale (phone app)",
            "entry_date": timezone.localtime(sale.created_at).date(),
            "source": LedgerEntry.Source.SALE,
            "verification": V.TRADER_REPORTED,
            "is_void": sale.status == "void",
        },
    )


def mirror_phone_expense(expense):
    """Keep one ledger line for each approved phone expense, so the monthly
    statement and its CSV include it. A claim that is waiting or was rejected
    has no line. It is the owner's word, so it stays trader-reported."""
    shop = _web_shop(expense.shop.owner)
    if expense.status != "approved" or shop is None:
        LedgerEntry.objects.filter(phone_expense=expense).delete()
        return
    LedgerEntry.objects.update_or_create(
        phone_expense=expense,
        defaults={
            "shop": shop,
            "entry_type": LedgerEntry.Type.EXPENSE,
            "category": PHONE_CATEGORIES[expense.category],
            "amount": Decimal(expense.amount) / 100,
            "description": (expense.note or f"{expense.get_category_display()} (phone app)")[:255],
            "entry_date": timezone.localtime(expense.spent_at).date(),
            "source": LedgerEntry.Source.MANUAL,
            "verification": V.TRADER_REPORTED,
            "is_void": False,
        },
    )


def create_sale_entry(sale, user=None):
    return LedgerEntry.objects.create(
        shop=sale.shop,
        entry_type=LedgerEntry.Type.INCOME,
        category=LedgerEntry.Category.SALES,
        amount=sale.total,
        description=f"Sale #{sale.id} ({sale.get_payment_method_display()})",
        entry_date=sale.sale_date,
        source=LedgerEntry.Source.SALE,
        verification=V.TRADER_REPORTED,
        sale=sale,
        created_by=user,
    )


def verify_sale_entry(sale):
    """Called when a mobile-money sale is matched to a payment."""
    LedgerEntry.objects.filter(sale=sale, is_void=False).update(verification=V.VERIFIED)


def void_sale_entry(sale):
    LedgerEntry.objects.filter(sale=sale).update(is_void=True, verification=V.TRADER_REPORTED)


def verify_cash_sales(shop, date):
    LedgerEntry.objects.filter(
        shop=shop, entry_date=date, source=LedgerEntry.Source.SALE, is_void=False,
        sale__payment_method="cash",
    ).update(verification=V.VERIFIED)


def unverify_cash_sales(shop, date):
    LedgerEntry.objects.filter(
        shop=shop, entry_date=date, source=LedgerEntry.Source.SALE, sale__payment_method="cash",
    ).update(verification=V.TRADER_REPORTED)
