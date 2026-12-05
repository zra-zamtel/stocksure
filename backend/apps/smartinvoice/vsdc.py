"""The VSDC bridge.

ZRA's VSDC (API spec ZRA_VSDC_DOC v1.0.2) is software a taxpayer installs after
applying and being approved. StockSure talks to it on the trader's behalf.

``SimulatedVsdc`` is a sandbox that behaves like the real thing: it registers
devices, refuses what a real VSDC refuses, numbers receipts per device and
answers with the same response shape (result code, receipt numbers, signature,
SDC id). What ZRA's side remembers lives in ``SandboxDevice`` and
``SandboxInvoice``. A real deployment adds a subclass that POSTs to the
installed VSDC and sets ``SMART_INVOICE_BACKEND``.

Result codes used here (spec section 4.14): ``000`` success, ``901`` not a
valid device, ``910`` request parameter error, ``994`` duplicate data. When
the VSDC cannot be reached at all there is no result code: the call raises
``VsdcUnavailable`` and the sale waits to be sent again.
"""

import hashlib
import secrets
from decimal import Decimal

from django.conf import settings
from django.db import IntegrityError, transaction
from django.utils import timezone
from django.utils.module_loading import import_string

REQUIRED_SALE_FIELDS = (
    "tpin", "bhfId", "invcNo", "orgInvcNo", "salesTyCd", "rcptTyCd", "salesSttsCd",
    "cfmDt", "salesDt", "totItemCnt", "totTaxblAmt", "totTaxAmt", "totAmt",
    "prchrAcptcYn", "regrId", "regrNm", "modrId", "modrNm", "itemList",
)
REQUIRED_ITEM_FIELDS = (
    "itemSeq", "itemCd", "itemNm", "pkgUnitCd", "pkg", "qtyUnitCd", "qty", "prc",
    "splyAmt", "dcRt", "dcAmt", "taxTyCd", "taxblAmt", "totTaxAmt", "totAmt",
)
CENT = Decimal("0.01")


class VsdcUnavailable(Exception):
    """The VSDC did not answer. Nothing was recorded; send again later."""


def _stamp(moment=None) -> str:
    return (moment or timezone.now()).strftime("%Y%m%d%H%M%S")


def _answer(code: str, message: str, data=None) -> dict:
    return {"resultCd": code, "resultMsg": message, "resultDt": _stamp(), "data": data}


def _amount(value) -> Decimal:
    return Decimal(str(value or 0)).quantize(CENT)


class BaseVsdc:
    simulated = True

    def init_device(self, tpin: str, branch_id: str, device_serial: str, taxpayer_name: str) -> dict:
        raise NotImplementedError

    def save_sales(self, request: dict) -> dict:
        raise NotImplementedError


def _check_amounts(request: dict) -> str | None:
    """What a VSDC would refuse in the figures, or None when they add up."""
    items = request["itemList"]
    if int(request["totItemCnt"]) != len(items):
        return "totItemCnt does not match the number of items"
    for item in items:
        seq = item["itemSeq"]
        supply = _amount(item["splyAmt"])
        if abs(_amount(item["prc"]) * Decimal(str(item["qty"])) - supply) > Decimal("0.05"):
            return f"item {seq}: prc x qty does not equal splyAmt"
        if supply - _amount(item["dcAmt"]) != _amount(item["taxblAmt"]):
            return f"item {seq}: splyAmt - dcAmt does not equal taxblAmt"
        if _amount(item["taxblAmt"]) + _amount(item["totTaxAmt"]) != _amount(item["totAmt"]):
            return f"item {seq}: taxblAmt + totTaxAmt does not equal totAmt"
    if sum(_amount(item["totAmt"]) for item in items) != _amount(request["totAmt"]):
        return "totAmt does not equal the sum of the items"
    if _amount(request["totTaxblAmt"]) + _amount(request["totTaxAmt"]) != _amount(request["totAmt"]):
        return "totTaxblAmt + totTaxAmt does not equal totAmt"
    return None


def sandbox_sdc_id(digest):
    """A 12-character device ID from a hex digest: SDC and nine digits."""
    return f"SDC{int(digest[:12], 16) % 10**9:09d}"


def sandbox_mrc_no(digest):
    """A machine registration number from a hex digest: ten digits."""
    return f"{int(digest[12:24], 16) % 10**10:010d}"


class SimulatedVsdc(BaseVsdc):
    """A sandbox VSDC. Nothing leaves the server."""

    simulated = True

    def init_device(self, tpin, branch_id, device_serial, taxpayer_name):
        from .models import SandboxDevice

        digest = hashlib.sha256(f"{tpin}:{branch_id}:{device_serial}".encode()).hexdigest().upper()
        device, _ = SandboxDevice.objects.get_or_create(
            tpin=tpin,
            branch_id=branch_id,
            defaults={
                "device_serial": device_serial,
                # Plain numbers, the way a certified device's IDs read.
                "sdc_id": sandbox_sdc_id(digest),
                "mrc_no": sandbox_mrc_no(digest),
            },
        )
        return _answer(
            "000",
            "It is succeeded",
            {
                "info": {
                    "tpin": tpin,
                    "taxprNm": taxpayer_name,
                    "bhfId": branch_id,
                    "dvcId": device.device_serial,
                    "sdcId": device.sdc_id,
                    "mrcNo": device.mrc_no,
                }
            },
        )

    def save_sales(self, request):
        from .models import SandboxDevice, SandboxInvoice

        missing = [key for key in REQUIRED_SALE_FIELDS if request.get(key) is None]
        for item in request.get("itemList") or []:
            missing += [f"itemList.{key}" for key in REQUIRED_ITEM_FIELDS if item.get(key) is None]
        if missing or not request.get("itemList"):
            return _answer("910", "Request parameter error: " + ", ".join(missing or ["itemList"]))

        device = SandboxDevice.objects.filter(tpin=request["tpin"], branch_id=request["bhfId"]).first()
        if device is None:
            return _answer("901", "It is not valid device")
        if device.offline:
            raise VsdcUnavailable("Smart Invoice is not answering (practice: ZRA offline).")

        problem = _check_amounts(request)
        if problem:
            return _answer("910", f"Request parameter error: {problem}")

        refund = request["rcptTyCd"] == "R"
        if refund:
            original = device.invoices.filter(
                invoice_no=request["orgInvcNo"], receipt_type="S"
            ).first()
            if original is None:
                return _answer("910", "Request parameter error: orgInvcNo is not a sale on this device")
            if _amount(request["totAmt"]) > original.total:
                return _answer("910", "Request parameter error: refund is more than the original sale")
            if request.get("rfdRsnCd") is None:
                return _answer("910", "Request parameter error: rfdRsnCd")

        try:
            with transaction.atomic():
                device = SandboxDevice.objects.select_for_update().get(pk=device.pk)
                if refund:
                    device.refund_receipts += 1
                    receipt_no = device.refund_receipts
                else:
                    device.sale_receipts += 1
                    receipt_no = device.sale_receipts
                device.total_receipts += 1
                device.save(update_fields=["sale_receipts", "refund_receipts", "total_receipts"])
                SandboxInvoice.objects.create(
                    device=device,
                    invoice_no=request["invcNo"],
                    receipt_type=request["rcptTyCd"],
                    original_invoice_no=request["orgInvcNo"] or 0,
                    total=_amount(request["totAmt"]),
                    receipt_no=receipt_no,
                )
        except IntegrityError:
            return _answer("994", "Overlapped data")

        return _answer(
            "000",
            "It is succeeded",
            {
                "rcptNo": receipt_no,
                "intrlData": secrets.token_hex(13).upper(),
                "rcptSign": secrets.token_hex(8).upper(),
                "totRcptNo": device.total_receipts,
                "vsdcRcptPbctDate": _stamp(),
                "sdcId": device.sdc_id,
                "mrcNo": device.mrc_no,
            },
        )


def get_vsdc() -> BaseVsdc:
    return import_string(settings.SMART_INVOICE_BACKEND)()


def set_practice_offline(tpin: str, branch_id: str, offline: bool) -> None:
    """Practice mode only: make the sandbox stop (or start) answering."""
    from .models import SandboxDevice

    SandboxDevice.objects.filter(tpin=tpin, branch_id=branch_id).update(offline=offline)


def practice_offline(tpin: str, branch_id: str) -> bool:
    from .models import SandboxDevice

    return SandboxDevice.objects.filter(tpin=tpin, branch_id=branch_id, offline=True).exists()
