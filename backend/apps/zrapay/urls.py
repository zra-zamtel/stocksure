from django.urls import path

from .views import ZraPaymentsView, ZraPaymentView

urlpatterns = [
    path("zra/payments", ZraPaymentsView.as_view(), name="zra-payments"),
    path("zra/payments/<str:prn>", ZraPaymentView.as_view(), name="zra-payment"),
]
