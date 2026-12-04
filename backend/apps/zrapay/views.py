from rest_framework import status
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle
from rest_framework.views import APIView

from apps.sync.models import TaxPeriod
from apps.sync.services import is_owner, resolve_shop

from . import services
from .models import ZraPayment


def _owner_shop(request, shop_id):
    shop = resolve_shop(request.user, shop_id)
    if shop is None:
        return None, Response({"code": "shop_not_found", "detail": "Sync the shop first."}, status=404)
    if not is_owner(request.user, shop):
        return None, Response({"code": "forbidden", "detail": "Only the shop owner can pay ZRA."}, status=403)
    return shop, None


class ZraPaymentsView(APIView):
    """GET  /api/v1/zra/payments?shopId=&periodId=  the latest payment for a period
    POST /api/v1/zra/payments {shopId, periodId, phone, amount, tpin?}  pay that amount (ngwee)
    """

    permission_classes = [IsAuthenticated]

    def get_throttles(self):
        if self.request.method == "POST":
            self.throttle_scope = "auth"
            return [ScopedRateThrottle()]
        return super().get_throttles()

    def get(self, request):
        shop, refused = _owner_shop(request, request.query_params.get("shopId"))
        if refused:
            return refused
        latest = ZraPayment.objects.filter(shop=shop, period_id=request.query_params.get("periodId")).first()
        if latest:
            latest = services.check(latest)
        return Response({"tpin": shop.tpin, "payment": services.payload(latest) if latest else None})

    def post(self, request):
        shop, refused = _owner_shop(request, request.data.get("shopId"))
        if refused:
            return refused
        period = TaxPeriod.objects.filter(shop=shop, id=request.data.get("periodId")).first()
        if period is None:
            return Response({"code": "sync_first", "detail": "Sync the tax period first."}, status=409)
        try:
            payment = services.start(
                shop=shop,
                period=period,
                phone=str(request.data.get("phone", "")),
                amount=request.data.get("amount"),
                tpin=(str(request.data["tpin"]) if request.data.get("tpin") else None),
            )
        except services.PayError as exc:
            return Response({"code": "validation", "detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        return Response(services.payload(payment), status=status.HTTP_201_CREATED)


def _owned_payment(request, prn: str):
    payment = ZraPayment.objects.select_related("shop").filter(prn=prn).first()
    if payment is None:
        return None, Response({"code": "not_found", "detail": "Unknown PRN."}, status=404)
    _shop, refused = _owner_shop(request, payment.shop_id)
    return (None, refused) if refused else (payment, None)


class ZraPaymentView(APIView):
    """GET /api/v1/zra/payments/<prn>  where the payment stands (the phone polls this)."""

    permission_classes = [IsAuthenticated]

    def get(self, request, prn: str):
        payment, refused = _owned_payment(request, prn)
        if refused:
            return refused
        return Response(services.payload(services.check(payment)))


class ZraPracticeAnswerView(APIView):
    """POST /api/v1/zra/payments/<prn>/practice {approve: bool}
    The owner's answer to the practice Zamtel Money prompt the app shows."""

    permission_classes = [IsAuthenticated]

    def post(self, request, prn: str):
        payment, refused = _owned_payment(request, prn)
        if refused:
            return refused
        try:
            payment = services.practice_answer(payment, approve=request.data.get("approve") is True)
        except services.PayError as exc:
            return Response({"code": "validation", "detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        return Response(services.payload(payment))
