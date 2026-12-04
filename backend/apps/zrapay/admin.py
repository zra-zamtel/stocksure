from django.contrib import admin

from .models import ZraPayment


@admin.register(ZraPayment)
class ZraPaymentAdmin(admin.ModelAdmin):
    list_display = ("prn", "shop", "amount", "status", "asked_at", "paid_at", "simulated")
    list_filter = ("status", "simulated")
