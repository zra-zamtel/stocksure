"""Rename sandbox device IDs from SDC-SIM-xxxxxx to plain numbers.

The IDs are shown to owners on the Smart Invoice screen and on each sale.
Every copy of an old ID (the sandbox device, the shop's link and its
receipts) gets the same new one.
"""

import hashlib

from django.db import migrations


def rename(apps, schema_editor):
    from apps.smartinvoice.vsdc import sandbox_mrc_no, sandbox_sdc_id

    SandboxDevice = apps.get_model("smartinvoice", "SandboxDevice")
    SmartInvoiceLink = apps.get_model("smartinvoice", "SmartInvoiceLink")
    SmartInvoiceReceipt = apps.get_model("smartinvoice", "SmartInvoiceReceipt")
    for device in SandboxDevice.objects.filter(sdc_id__startswith="SDC-SIM-"):
        digest = hashlib.sha256(f"{device.tpin}:{device.branch_id}:{device.device_serial}".encode()).hexdigest().upper()
        old_sdc, old_mrc = device.sdc_id, device.mrc_no
        new_sdc, new_mrc = sandbox_sdc_id(digest), sandbox_mrc_no(digest)
        device.sdc_id, device.mrc_no = new_sdc, new_mrc
        device.save(update_fields=["sdc_id", "mrc_no"])
        SmartInvoiceLink.objects.filter(sdc_id=old_sdc).update(sdc_id=new_sdc, mrc_no=new_mrc)
        SmartInvoiceReceipt.objects.filter(sdc_id=old_sdc).update(sdc_id=new_sdc)
        SmartInvoiceReceipt.objects.filter(mrc_no=old_mrc).update(mrc_no=new_mrc)


class Migration(migrations.Migration):
    dependencies = [
        ("smartinvoice", "0002_sandbox_device_invoice"),
    ]

    operations = [
        migrations.RunPython(rename, migrations.RunPython.noop),
    ]
