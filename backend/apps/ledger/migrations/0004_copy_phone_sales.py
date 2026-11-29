"""Give sales that synced before phone sales reached the ledger their income line.

``seed_demo`` writes each of its web sales into the phone store a second time
(ids ``demo-sale-...``) for the tax estimate. Those already have a line, so
copying them would count the same money twice.
"""
from decimal import Decimal

from django.db import migrations
from django.utils import timezone


def copy_phone_sales(apps, schema_editor):
    Sale = apps.get_model("sync", "Sale")
    Shop = apps.get_model("shops", "Shop")
    LedgerEntry = apps.get_model("ledger", "LedgerEntry")

    web_shops = {}
    entries = []
    sales = (
        Sale.objects.filter(status="active", total__gt=0, ledger_entry__isnull=True)
        .exclude(id__startswith="demo-sale-")
        .select_related("shop")
    )
    for sale in sales.iterator(chunk_size=500):
        owner = sale.shop.owner_id
        if owner not in web_shops:
            web_shops[owner] = Shop.objects.filter(owner_id=owner).order_by("id").first()
        if web_shops[owner] is None:
            continue
        entries.append(
            LedgerEntry(
                shop=web_shops[owner],
                entry_type="income",
                category="sales",
                amount=Decimal(sale.total) / 100,
                description="Sale (phone app)",
                entry_date=timezone.localtime(sale.created_at).date(),
                source="sale",
                verification="trader_reported",
                phone_sale=sale,
            )
        )
    LedgerEntry.objects.bulk_create(entries, batch_size=500)


def remove_copies(apps, schema_editor):
    apps.get_model("ledger", "LedgerEntry").objects.filter(phone_sale__isnull=False).delete()


class Migration(migrations.Migration):
    dependencies = [
        ("ledger", "0003_ledgerentry_phone_sale"),
        ("shops", "0001_initial"),
        ("sync", "0005_reconciliation_closed_at_reconciliation_closed_by_and_more"),
    ]

    operations = [migrations.RunPython(copy_phone_sales, remove_copies)]
