"""Rename the SDC-SIM IDs that 0003 could not match to a sandbox device.

A link can outlive the sandbox device it was given (a demo reset made a new
one), so 0003 found nothing to match it by. Each leftover link gets numbers
from its own TPIN, branch and serial, and its shop's receipts follow it.
"""

import hashlib

from django.db import migrations


def rename(apps, schema_editor):
    from apps.smartinvoice.vsdc import sandbox_mrc_no, sandbox_sdc_id

    SmartInvoiceLink = apps.get_model("smartinvoice", "SmartInvoiceLink")
    SmartInvoiceReceipt = apps.get_model("smartinvoice", "SmartInvoiceReceipt")
    for link in SmartInvoiceLink.objects.filter(sdc_id__startswith="SDC-SIM-"):
        digest = hashlib.sha256(f"{link.tpin}:{link.branch_id}:{link.device_serial}".encode()).hexdigest().upper()
        old_sdc = link.sdc_id
        link.sdc_id, link.mrc_no = sandbox_sdc_id(digest), sandbox_mrc_no(digest)
        link.save(update_fields=["sdc_id", "mrc_no"])
        SmartInvoiceReceipt.objects.filter(shop_id=link.shop_id, sdc_id=old_sdc).update(
            sdc_id=link.sdc_id, mrc_no=link.mrc_no
        )
    # Any receipt still carrying an old ID belongs to no link now; give it its shop's.
    for receipt in SmartInvoiceReceipt.objects.filter(sdc_id__startswith="SDC-SIM-"):
        link = SmartInvoiceLink.objects.filter(shop_id=receipt.shop_id).first()
        if link:
            receipt.sdc_id, receipt.mrc_no = link.sdc_id, link.mrc_no
            receipt.save(update_fields=["sdc_id", "mrc_no"])


class Migration(migrations.Migration):
    dependencies = [
        ("smartinvoice", "0003_plain_device_ids"),
    ]

    operations = [
        migrations.RunPython(rename, migrations.RunPython.noop),
    ]
