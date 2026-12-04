from django.urls import path

from .views import ZraPaymentsView, ZraPaymentView, ZraPracticeAnswerView

urlpatterns = [
    path("zra/payments", ZraPaymentsView.as_view(), name="zra-payments"),
    path("zra/payments/<str:prn>", ZraPaymentView.as_view(), name="zra-payment"),
    path("zra/payments/<str:prn>/practice", ZraPracticeAnswerView.as_view(), name="zra-payment-practice"),
]
