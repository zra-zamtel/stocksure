import json

from django.test import TestCase

from apps.smartinvoice.models import SmartInvoiceLink, SmartInvoiceReceipt
from apps.sync.models import Sale, SyncChange

from .test_sync import NOW, SyncBase, auth, sale_payload

TPIN = "1002003004"

class SmartInvoiceBase(SyncBase, TestCase):
    def setUp(self):
        super().setUp()
        self.push_schema()

    def push(self, changes, user=None):
        # Sales are sent after the sync transaction commits, as in production.
        with self.captureOnCommitCallbacks(execute=True):
            return super().push(changes, user=user)

    def connect(self, tpin=TPIN, user=None):
        return self.client.post(
            "/api/v1/smart-invoice/connect",
            data=json.dumps({"shopId": "shop_1", "tpin": tpin}),
            content_type="application/json",
            **auth(user or self.owner),
        )

    def sell(self, sale_id="sale_1"):
        payload = sale_payload()
        if sale_id != "sale_1":
            text = json.dumps(payload)
            for old_id in ("sale_1", "line_1", "pay_1"):
                text = text.replace(f'"{old_id}"', f'"{old_id}_{sale_id}"' if old_id != "sale_1" else f'"{sale_id}"')
            payload = json.loads(text)
        response = self.push([self.change(f"q_{sale_id}", "sale", sale_id, payload)])
        self.assertEqual(response.json()["rejected"], [])

class SmartInvoiceTests(SmartInvoiceBase):
    def test_connecting_registers_the_device_and_sends_earlier_sales(self):
        self.sell()

        response = self.connect(tpin="100-200-3004")

        self.assertEqual(response.status_code, 200, response.content)
        body = response.json()
        self.assertTrue(body["connected"])
        self.assertTrue(body["simulated"])
        self.assertEqual(body["tpin"], TPIN)
        self.assertEqual(body["sentCount"], 1)
        self.assertEqual(body["waitingCount"], 0)
        receipt = SmartInvoiceReceipt.objects.get()
        self.assertEqual(receipt.result_code, "000")
        self.assertTrue(receipt.receipt_signature)

    def test_a_tpin_needs_ten_digits(self):
        response = self.connect(tpin="12345")
        self.assertEqual(response.status_code, 400)
        self.assertFalse(SmartInvoiceLink.objects.exists())

    def test_only_the_owner_can_connect(self):
        response = self.connect(user=self.staff)
        self.assertIn(response.status_code, (403, 404))

    def test_a_new_sale_is_sent_as_a_turnover_tax_invoice(self):
        self.connect()
        self.sell()

        receipt = SmartInvoiceReceipt.objects.get(sale_id="sale_1")
        request = receipt.request
        self.assertEqual(request["tpin"], TPIN)
        self.assertEqual(request["rcptTyCd"], "S")
        self.assertEqual(request["salesTyCd"], "N")
        self.assertEqual(request["invcNo"], 1)
        self.assertEqual(request["totAmt"], Sale.objects.get(id="sale_1").total / 100)
        self.assertEqual(request["totTaxAmt"], 0)
        item = request["itemList"][0]
        self.assertEqual(item["taxTyCd"], "TOT")
        self.assertRegex(item["itemCd"], r"^ZM2NTU\d{7}$")
        self.assertEqual(request["regrNm"], "Given")

    def test_the_phone_pulls_the_receipt(self):
        self.connect()
        self.sell()

        for user in (self.owner, self.staff):
            changes = self.client.get("/api/v1/sync/pull?cursor=0", **auth(user)).json()["changes"]
            receipts = [c for c in changes if c["entity"] == "smart_invoice_receipt"]
            self.assertEqual(len(receipts), 1)
            self.assertEqual(receipts[0]["payload"]["saleId"], "sale_1")
            self.assertEqual(receipts[0]["payload"]["resultCode"], "000")

    def test_a_void_sends_a_refund_that_points_at_the_original(self):
        self.connect()
        self.sell()
        self.push(
            [
                self.change(
                    "q_void",
                    "sale",
                    "sale_1",
                    {"sale": {"id": "sale_1", "status": "void", "voidReason": "Wrong size", "updatedAt": NOW}},
                    operation="update",
                )
            ]
        )

        refund = SmartInvoiceReceipt.objects.get(sale_id="sale_1", receipt_type="R")
        self.assertEqual(refund.request["rcptTyCd"], "R")
        self.assertEqual(refund.request["orgInvcNo"], 1)
        self.assertEqual(refund.request["rfdRsnCd"], "13")
        self.assertEqual(refund.invoice_no, 2)

    def test_replaying_a_sale_does_not_send_it_twice(self):
        self.connect()
        self.sell()
        self.sell()

        self.assertEqual(SmartInvoiceReceipt.objects.count(), 1)
        self.assertEqual(SyncChange.objects.filter(entity="smart_invoice_receipt").count(), 1)

    def test_nothing_is_sent_before_the_shop_connects(self):
        self.sell()
        self.assertFalse(SmartInvoiceReceipt.objects.exists())

    def test_the_owner_can_see_what_was_sent(self):
        self.connect()
        self.sell()

        response = self.client.get("/api/v1/smart-invoice/sales/sale_1", **auth(self.owner))

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["receipts"][0]["request"]["itemList"][0]["taxTyCd"], "TOT")

    def test_a_ussd_sale_is_sent_as_one_general_line(self):
        from apps.ussd.services import handle

        self.connect()
        with self.captureOnCommitCallbacks(execute=True):
            handle("0965551122", "4821*1*150*2*1*2")

        receipt = SmartInvoiceReceipt.objects.get()
        self.assertEqual(receipt.request["pmtTyCd"], "06")
        self.assertEqual(receipt.request["itemList"][0]["itemNm"], "Goods sold (amount only)")

class SandboxRealismTests(SmartInvoiceBase):
    """The sandbox refuses what a real VSDC refuses, and sales wait when ZRA is away."""

    def void(self, sale_id="sale_1", code=None):
        body = {"id": sale_id, "status": "void", "voidReason": "Mistake", "updatedAt": NOW}
        if code:
            body["voidCode"] = code
        self.push([self.change(f"q_void_{sale_id}", "sale", sale_id, {"sale": body}, operation="update")])

    def practice(self, offline):
        with self.captureOnCommitCallbacks(execute=True):
            return self.client.post(
                "/api/v1/smart-invoice/practice",
                data=json.dumps({"shopId": "shop_1", "zraOffline": offline}),
                content_type="application/json",
                **auth(self.owner),
            )

    def status(self):
        return self.client.get("/api/v1/smart-invoice/status?shopId=shop_1", **auth(self.owner)).json()

    def test_receipts_are_numbered_per_device_and_per_type(self):
        self.connect()
        self.sell("sale_1")
        self.sell("sale_2")
        self.void("sale_1")

        first = SmartInvoiceReceipt.objects.get(sale_id="sale_1", receipt_type="S")
        second = SmartInvoiceReceipt.objects.get(sale_id="sale_2", receipt_type="S")
        refund = SmartInvoiceReceipt.objects.get(sale_id="sale_1", receipt_type="R")
        self.assertEqual((first.receipt_no, second.receipt_no, refund.receipt_no), (1, 2, 1))
        self.assertEqual(refund.total_receipt_no, 3)

    def test_the_cancel_reason_picks_the_refund_code(self):
        self.connect()
        self.sell()
        self.void(code="wrong_amount")

        refund = SmartInvoiceReceipt.objects.get(sale_id="sale_1", receipt_type="R")
        self.assertEqual(refund.request["rfdRsnCd"], "09")

    def test_an_unknown_cancel_reason_is_refused(self):
        self.sell()
        response = self.push(
            [
                self.change(
                    "q_bad_void",
                    "sale",
                    "sale_1",
                    {"sale": {"id": "sale_1", "status": "void", "voidCode": "bored", "updatedAt": NOW}},
                    operation="update",
                )
            ]
        )
        self.assertEqual(len(response.json()["rejected"]), 1)

    def test_a_used_invoice_number_is_refused_and_the_sale_goes_with_the_next_one(self):
        from apps.smartinvoice.models import SandboxDevice, SandboxInvoice

        self.connect()
        device = SandboxDevice.objects.get()
        SandboxInvoice.objects.create(device=device, invoice_no=1, receipt_type="S", total=1, receipt_no=99)

        self.sell()

        receipt = SmartInvoiceReceipt.objects.get(sale_id="sale_1")
        self.assertEqual(receipt.result_code, "000")
        self.assertEqual(receipt.invoice_no, 2)
        operations = list(
            SyncChange.objects.filter(entity="smart_invoice_receipt").values_list("operation", flat=True)
        )
        self.assertEqual(operations, ["create", "update"])

    def test_sales_wait_while_zra_is_offline_and_go_when_it_is_back(self):
        self.connect()
        self.assertEqual(self.practice(True).status_code, 200)

        self.sell("sale_1")
        self.sell("sale_2")

        self.assertFalse(SmartInvoiceReceipt.objects.exists())
        status = self.status()
        self.assertTrue(status["zraOffline"])
        self.assertEqual(status["waitingCount"], 2)

        status = self.practice(False).json()

        self.assertFalse(status["zraOffline"])
        self.assertEqual(status["waitingCount"], 0)
        self.assertEqual(status["sentCount"], 2)
        numbers = sorted(SmartInvoiceReceipt.objects.values_list("invoice_no", flat=True))
        self.assertEqual(numbers, [1, 2])

    def test_send_now_sends_what_is_waiting(self):
        from apps.smartinvoice.models import SandboxDevice

        self.connect()
        self.practice(True)
        self.sell()
        SandboxDevice.objects.update(offline=False)

        response = self.client.post(
            "/api/v1/smart-invoice/send",
            data=json.dumps({"shopId": "shop_1"}),
            content_type="application/json",
            **auth(self.owner),
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["sentCount"], 1)

    def test_only_the_owner_can_switch_practice_offline(self):
        self.connect()
        response = self.client.post(
            "/api/v1/smart-invoice/practice",
            data=json.dumps({"shopId": "shop_1", "zraOffline": True}),
            content_type="application/json",
            **auth(self.staff),
        )
        self.assertIn(response.status_code, (403, 404))

class SimulatedVsdcTests(TestCase):
    """The sandbox on its own, with requests built by hand."""

    def setUp(self):
        from apps.smartinvoice.vsdc import SimulatedVsdc

        self.vsdc = SimulatedVsdc()
        self.vsdc.init_device(TPIN, "000", "STOCKSURE-1", "Given")

    def request(self, **changes):
        item = {
            "itemSeq": 1, "itemCd": "ZM2NTU0000001", "itemNm": "Soap", "pkgUnitCd": "NT", "pkg": 2,
            "qtyUnitCd": "U", "qty": 2, "prc": 10.0, "splyAmt": 20.0, "dcRt": 0, "dcAmt": 0,
            "taxTyCd": "TOT", "taxblAmt": 20.0, "totTaxAmt": 0, "totAmt": 20.0,
        }
        body = {
            "tpin": TPIN, "bhfId": "000", "invcNo": 1, "orgInvcNo": 0, "salesTyCd": "N", "rcptTyCd": "S",
            "salesSttsCd": "02", "cfmDt": "20261204100000", "salesDt": "20261204", "totItemCnt": 1,
            "totTaxblAmt": 20.0, "totTaxAmt": 0, "totAmt": 20.0, "prchrAcptcYn": "N", "regrId": "u",
            "regrNm": "Given", "modrId": "u", "modrNm": "Given", "itemList": [item],
        }
        body.update(changes)
        return body

    def test_figures_that_do_not_add_up_are_refused(self):
        result = self.vsdc.save_sales(self.request(totAmt=25.0, totTaxblAmt=25.0))
        self.assertEqual(result["resultCd"], "910")
        self.assertIn("sum of the items", result["resultMsg"])

    def test_an_unregistered_device_is_refused(self):
        result = self.vsdc.save_sales(self.request(tpin="9999999999"))
        self.assertEqual(result["resultCd"], "901")

    def test_a_refund_must_point_at_a_sale_on_this_device(self):
        result = self.vsdc.save_sales(self.request(rcptTyCd="R", invcNo=2, orgInvcNo=7, rfdRsnCd="13"))
        self.assertEqual(result["resultCd"], "910")

    def test_the_same_invoice_number_twice_is_duplicate_data(self):
        self.assertEqual(self.vsdc.save_sales(self.request())["resultCd"], "000")
        self.assertEqual(self.vsdc.save_sales(self.request())["resultCd"], "994")
