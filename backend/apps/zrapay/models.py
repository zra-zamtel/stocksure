from django.db import models

from apps.sync.models import Shop, TaxPeriod


class ZraPayment(models.Model):
    """One payment of turnover tax to ZRA, the way ZRA takes it.

    ZRA takes tax against a PRN (payment registration number) made on
    TaxOnline for one amount; an unused PRN expires after 7 days. The owner
    pays it from Zamtel Money and approves the prompt on their own phone, so
    StockSure never sees their PIN.

    Simulated: no PRN is made with ZRA and no money moves. A real one swaps
    the two steps in ``services`` for TaxOnline and a Zamtel collections API.
    """

    class Status(models.TextChoices):
        WAITING = "waiting", "Waiting for the owner to approve"
        PAID = "paid", "Paid"
        FAILED = "failed", "Not paid"

    shop = models.ForeignKey(Shop, on_delete=models.CASCADE, related_name="zra_payments")
    period = models.ForeignKey(TaxPeriod, on_delete=models.CASCADE, related_name="zra_payments")
    tpin = models.CharField(max_length=10)
    prn = models.CharField(max_length=12, unique=True)
    amount = models.PositiveIntegerField()  # ngwee
    prn_expires_at = models.DateTimeField()
    phone = models.CharField(max_length=15)
    status = models.CharField(max_length=8, choices=Status.choices, default=Status.WAITING)
    failure = models.CharField(max_length=200, blank=True)
    asked_at = models.DateTimeField()
    paid_at = models.DateTimeField(null=True, blank=True)
    # What ZRA and Zamtel give back once the money has gone.
    zra_receipt_no = models.CharField(max_length=20, blank=True)
    wallet_reference = models.CharField(max_length=20, blank=True)
    pot_entry_id = models.CharField(max_length=64, blank=True)
    simulated = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]
