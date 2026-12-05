"""Reviewed tax guidance and shop data for TaxMate."""
import re
from datetime import date, timedelta
from decimal import Decimal

from django.core.exceptions import ValidationError
from django.db.models import Count, Sum
from django.db.models.functions import TruncDate, TruncMonth
from django.utils import timezone
from rest_framework.exceptions import ValidationError as APIValidationError

from apps.sync.models import (
    Payment as SyncedPayment,
)
from apps.sync.models import (
    ProductVariant as SyncedVariant,
)
from apps.sync.models import (
    Reconciliation as SyncedReconciliation,
)
from apps.sync.models import (
    Sale as SyncedSale,
)
from apps.sync.models import (
    Shop as SyncedShop,
)
from apps.sync.models import (
    TaxPeriod as SyncedTaxPeriod,
)
from apps.tax import services as tax_services
from apps.tax.models import DISCLAIMER

from .models import DEFAULT_OFFICIAL_CHANNEL, ReviewedAnswer

STOPWORDS = {
    "a", "an", "the", "is", "are", "do", "does", "i", "my", "me", "we", "our", "you", "your", "to", "of",
    "for", "in", "on", "and", "or", "it", "this", "that", "what", "how", "when", "can", "should", "will",
    "be", "by", "with", "about", "if", "as", "at", "so", "need", "have", "get",
}
ANSWER_SCORE = 3
RELATED_SCORE = 2

NO_ANSWER = (
    "I do not have a reviewed answer for that yet. Please ask ZRA directly, or try one of the topics below."
)


def tokens(text):
    return {t for t in re.findall(r"[a-z0-9]+", (text or "").lower()) if t not in STOPWORDS and len(t) > 1}


def requested_stats(question):
    """Identify which shop facts the question explicitly asks to see."""
    text = re.sub(r"[^a-z0-9\s]", " ", (question or "").lower())
    metric = bool(re.search(
        r"\b(how much|how many|how are my|how is my|what are my|what is my|what was my|"
        r"what were my|show|check|compare|total|summary|figures|stats|levels|quantity|count|"
        r"which provider|which network|records)\b", text
    ))
    words = tokens(text)
    has_sales = bool(words & {"sale", "sales", "turnover", "revenue", "income", "earned", "earnings", "sold", "made"})
    has_stock = bool(words & {"stock", "stocks", "inventory", "product", "products", "unit", "units", "quantity"})
    has_cash = bool(words & {"cash", "counted", "drawer", "variance", "reconciliation"})
    has_payment = bool(words & {"payment", "payments", "mobile", "money", "mtn", "airtel", "zamtel", "provider", "network"})
    has_tax = bool(words & {"tax", "taxes", "taxpot"})
    sections = []
    if has_sales and (metric or words & {"looking", "made", "sold"} or re.search(r"\bhow are (my )?sales\b", text)):
        sections.append("sales")
    if has_stock and (metric or words & {"low", "out"}):
        sections.append("stock")
    if has_cash and (metric or words & {"counted", "variance"}):
        sections.append("cash")
    if has_payment and (metric or words & {"mtn", "airtel", "zamtel", "provider", "network"}):
        sections.append("payments")
    if has_tax and words & {"paid", "status"}:
        sections.append("tax_paid")
    if has_tax and (words & {"estimate", "estimated", "due", "owing", "owe", "turnover"} or (metric and "paid" not in words)):
        sections.append("tax_estimate")
    return sections


def context_sections_for_question(question, history=()):
    """Keyword fallback: which shop facts a question and its follow-ups are about."""
    def topics(text):
        normalized = re.sub(r"[^a-z0-9\s]", " ", (text or "").lower())
        # A definition request needs tax/sales terminology, not the owner's
        # private business figures.
        if re.search(r"\b(what does|what is|what are|define)\b.+\b(mean|definition)\b", normalized):
            return []
        words = tokens(normalized)
        sections = []
        if words & {"sale", "sales", "sell", "sold", "turnover", "revenue", "income", "profit", "earned", "earnings", "made"}:
            sections.append("sales")
        if words & {"stock", "stocks", "inventory", "product", "products", "unit", "units", "quantity", "restock"}:
            sections.append("stock")
        if words & {"cash", "counted", "drawer", "variance", "reconciliation"}:
            sections.append("cash")
        asks_tax = bool(words & {"tax", "taxes", "taxpot"})
        if not asks_tax and words & {"payment", "payments", "mobile", "money", "mtn", "airtel", "zamtel", "provider", "network"}:
            sections.append("payments")
        if asks_tax:
            # Tax planning questions can depend on both the saved status and
            # the shop's validated estimate even when they don't ask for a total.
            sections.extend(("tax_paid", "tax_estimate"))
        return sections

    selected = topics(question)
    if selected:
        return list(dict.fromkeys(selected))

    text = (question or "").strip().lower()
    if not text or not re.search(
        r"\b(what about|how about|and|why|then|yesterday|today|last month|last week|"
        r"compared to|can you explain|tell me more|is that good|what does that mean)\b",
        text,
    ):
        return []
    for message in reversed(history or []):
        if message.get("role") != "user":
            continue
        selected = topics(message.get("content", ""))
        if selected:
            return list(dict.fromkeys(selected))
    return []


def context_for_stats(context, sections, question=""):
    """Give the chat model and phone only the fact groups the user requested."""
    if not context.get("available") or not sections:
        return None
    selected = {"available": True, "requested_stats": sections}
    if "sales" in sections:
        for key in ("sales_period", "verified_sales_zmw", "unmatched_or_unverified_sales_zmw",
                    "sales_counted_for_estimate_zmw", "year_to_date_sales_zmw", "sales_by_month", "sales_by_day"):
            if key in context:
                selected[key] = context[key]
    if "stock" in sections:
        selected["stock"] = context.get("stock")
    if "cash" in sections:
        for key in ("cash_sales_this_period_zmw", "cash_closes"):
            if key in context:
                selected[key] = context[key]
    if "payments" in sections:
        for key in ("payments_this_period", "payments_by_month"):
            if key in context:
                selected[key] = context[key]
    if "tax_paid" in sections or "tax_estimate" in sections:
        periods = _periods_matching_question(context.get("tax_periods", []), question)
        has_explicit_period = bool(re.search(r"\b20\d{2}\b", question)) or any(
            month in question.lower() for month in (
                "january", "february", "march", "april", "may", "june", "july", "august",
                "september", "october", "november", "december",
            )
        )
        if "tax_estimate" in sections and not has_explicit_period and "estimated_tax_zmw" in context:
            selected["estimated_tax_zmw"] = context["estimated_tax_zmw"]
        if "tax_estimate" in sections and "warnings" in context:
            selected["warnings"] = context["warnings"]
        selected["tax_periods"] = []
        for item in periods:
            period = {"period": item["period"]}
            if "tax_paid" in sections:
                period["paid"] = item["paid"]
            if "tax_estimate" in sections:
                period["estimated_tax_zmw"] = item["estimated_tax_zmw"]
            selected["tax_periods"].append(period)
    return selected


def _periods_matching_question(periods, question):
    text = (question or "").lower()
    month_names = (
        "january", "february", "march", "april", "may", "june", "july", "august",
        "september", "october", "november", "december",
    )
    month = next((name for name in month_names if name in text), None)
    year = re.search(r"\b20\d{2}\b", text)
    if month or year:
        return [item for item in periods if (not month or month in item["period"].lower())
                and (not year or year.group(0) in item["period"])]
    return periods[:1]


def score(q_tokens, answer):
    kw = tokens(answer.keywords)
    qt = tokens(answer.question)
    # Keywords count double: they are written for matching.
    return 2 * len(q_tokens & kw) + len(q_tokens & qt)


def ask(question, language="en"):
    q = tokens(question)
    candidates = ReviewedAnswer.objects.filter(is_reviewed=True)
    scored = sorted(((score(q, a), a) for a in candidates), key=lambda x: -x[0])
    best_score, best = scored[0] if scored else (0, None)

    base = {"disclaimer": DISCLAIMER, "official_channel": DEFAULT_OFFICIAL_CHANNEL}
    if best is None or best_score < ANSWER_SCORE:
        topics = [a for s, a in scored if s > 0][:3] or list(candidates[:5])
        return None, 0, {
            **base, "answered": False, "answer": NO_ANSWER,
            "suggested_topics": [{"id": a.id, "question": a.question} for a in topics],
        }
    related = [a for s, a in scored[1:4] if s >= RELATED_SCORE]
    return best, best_score, reviewed_payload(best, language, related)


def reviewed_payload(best, language, related=()):
    """The reply for one reviewed answer, in Nyanja only when that version was reviewed."""
    use_ny = language == "ny" and bool(best.answer_ny)
    note = ""
    if language == "ny" and not use_ny:
        note = "The Nyanja version of this answer has not been reviewed yet, so it is shown in English."
    return {
        "disclaimer": DISCLAIMER, "official_channel": best.official_channel or DEFAULT_OFFICIAL_CHANNEL,
        "answered": True, "id": best.id, "category": best.category, "question": best.question,
        "answer": best.answer_ny if use_ny else best.answer_en,
        "language": "ny" if use_ny else "en", "language_note": note,
        "reviewed_on": best.reviewed_on,
        "type": "general guidance, not official tax advice",
        "related": [{"id": a.id, "question": a.question} for a in related],
    }


def current_shop_context(shop):
    """Return only aggregated, server-derived synced sales data for this shop."""
    today = timezone.localdate()
    start = date(today.year, today.month, 1)
    sync_shops = SyncedShop.objects.filter(owner=shop.owner)
    # The existing data model links the legacy tax Shop and the sync Shop by
    # owner, not by a foreign key. Fail closed if either side becomes ambiguous.
    if sync_shops.count() != 1 or shop.owner.owned_shops.filter(is_active=True).count() != 1:
        return {"available": False, "period": f"{today:%B %Y}", "reason": "shop_mapping_ambiguous"}
    sync_shop = sync_shops.first()
    if sync_shop is None:
        return {"available": False, "period": f"{today:%B %Y}", "reason": "no_synced_shop"}

    def total_between(period_start, period_end, *, verified_only=False):
        sales = SyncedSale.objects.filter(
            shop=sync_shop,
            status=SyncedSale.Status.ACTIVE,
            created_at__date__gte=period_start,
            created_at__date__lte=period_end,
        )
        if verified_only:
            sales = sales.filter(reconcile_status=SyncedSale.Reconcile.MATCHED)
        return sales.aggregate(total=Sum("total"))["total"] or 0

    monthly_total = total_between(start, today)
    verified_total = total_between(start, today, verified_only=True)
    ytd_total = total_between(date(today.year, 1, 1), today)
    # Synced sale amounts are stored in ngwee; the API sends clear ZMW decimal strings.
    def zmw(amount):
        return str((Decimal(amount) / 100).quantize(Decimal("0.01")))

    # Compact, shop-scoped summaries only: no item descriptions, customers,
    # payment references, raw messages or tax identifiers enter the AI prompt.
    variants = SyncedVariant.objects.filter(shop=sync_shop, product__archived_at__isnull=True).annotate(on_hand=Sum("movements__quantity_change"))
    stock_rows = list(variants.values("on_hand", "low_stock_level"))
    stock_total = sum(row["on_hand"] or 0 for row in stock_rows)
    low_stock_count = sum(1 for row in stock_rows if (row["on_hand"] or 0) <= row["low_stock_level"])
    stock_details = []
    for row in variants.select_related("product").order_by("on_hand", "product__name").values(
        "product__name", "size", "colour", "attributes_json", "on_hand", "low_stock_level"
    )[:50]:
        attributes = [item.get("value") for item in row["attributes_json"] or [] if item.get("value")]
        variant = attributes or [value for value in (row["size"], row["colour"]) if value]
        stock_details.append({
            "product": row["product__name"], "variant": " / ".join(variant) or None,
            "units_on_hand": row["on_hand"] or 0, "low_stock_level": row["low_stock_level"],
        })

    year_start = date(today.year - 1, today.month, min(today.day, 28))
    sales_by_month = [
        {"month": row["month"].strftime("%Y-%m"), "total_zmw": zmw(row["total"]), "sale_count": row["count"]}
        for row in SyncedSale.objects.filter(
            shop=sync_shop, status=SyncedSale.Status.ACTIVE, created_at__date__gte=year_start,
            created_at__date__lte=today,
        ).annotate(month=TruncMonth("created_at")).values("month").annotate(
            total=Sum("total"), count=Count("id")
        ).order_by("month")
    ]
    daily_start = today - timedelta(days=30)
    sales_by_day = [
        {"day": row["day"].isoformat(), "total_zmw": zmw(row["total"]), "sale_count": row["count"]}
        for row in SyncedSale.objects.filter(
            shop=sync_shop, status=SyncedSale.Status.ACTIVE, created_at__date__gte=daily_start,
            created_at__date__lte=today,
        ).annotate(day=TruncDate("created_at")).values("day").annotate(
            total=Sum("total"), count=Count("id")
        ).order_by("day")
    ]

    payment_rows = SyncedPayment.objects.filter(
        shop=sync_shop,
        sale__status=SyncedSale.Status.ACTIVE,
        sale__created_at__date__gte=start,
        sale__created_at__date__lte=today,
    ).values("method", "provider").annotate(total=Sum("amount"), count=Count("id"))
    payment_summary = [
        {"method": row["method"], "provider": row["provider"] or None, "total_zmw": zmw(row["total"]), "payment_count": row["count"]}
        for row in payment_rows
    ]
    payments_by_month = [
        {"month": row["month"].strftime("%Y-%m"), "method": row["method"], "provider": row["provider"] or None,
         "total_zmw": zmw(row["total"]), "payment_count": row["count"]}
        for row in SyncedPayment.objects.filter(
            shop=sync_shop, sale__status=SyncedSale.Status.ACTIVE,
            sale__created_at__date__gte=year_start, sale__created_at__date__lte=today,
        ).annotate(month=TruncMonth("sale__created_at")).values("month", "method", "provider").annotate(
            total=Sum("amount"), count=Count("id")
        ).order_by("month", "method", "provider")
    ]
    cash_sales = SyncedPayment.objects.filter(
        shop=sync_shop, method=SyncedPayment.Method.CASH, sale__status=SyncedSale.Status.ACTIVE,
        sale__created_at__date__gte=start, sale__created_at__date__lte=today,
    ).aggregate(total=Sum("amount"))["total"] or 0

    closes = list(SyncedReconciliation.objects.filter(shop=sync_shop, day__lte=today).order_by("-day")[:10])
    tax_periods = list(SyncedTaxPeriod.objects.filter(shop=sync_shop, starts_on__lte=today).order_by("-starts_on")[:12])

    context = {
        "available": True,
        "sales_period": f"{start:%d %b %Y} to {today:%d %b %Y}",
        "verified_sales_zmw": zmw(verified_total),
        "unmatched_or_unverified_sales_zmw": zmw(monthly_total - verified_total),
        "sales_counted_for_estimate_zmw": zmw(monthly_total),
        "year_to_date_sales_zmw": zmw(ytd_total),
        "unverified_sales_included": True,
        "sales_are_synced_records_only": True,
        "stock": {
            "variant_count": len(stock_rows),
            "units_on_hand": stock_total,
            "low_or_out_of_stock_variants": low_stock_count,
            "items": stock_details,
            "items_truncated": len(stock_rows) > len(stock_details),
        },
        "sales_by_month": sales_by_month,
        "sales_by_day": sales_by_day,
        "payments_this_period": payment_summary,
        "payments_by_month": payments_by_month,
        "cash_sales_this_period_zmw": zmw(cash_sales),
        "cash_closes": [
            {
                "day": close.day.isoformat(), "counted_cash_zmw": zmw(close.counted_cash) if close.counted_cash is not None else None,
                "expected_drawer_cash_zmw": zmw(close.expected_cash), "opening_float_zmw": zmw(close.opening_float),
                "variance_zmw": zmw(close.counted_cash - close.expected_cash) if close.counted_cash is not None else None,
                "closed": close.status == SyncedReconciliation.Status.CLOSED,
            }
            for close in closes
        ],
        "tax_periods": [
            {"period": period.starts_on.strftime("%B %Y"), "paid": period.paid,
             "estimated_tax_zmw": zmw(period.estimated_tax), "turnover_zmw": zmw(period.turnover)}
            for period in tax_periods
        ],
        "rules_validated": False,
        "warnings": [],
    }
    try:
        result = tax_services.compute_estimate(shop, start, today)
    except (ValidationError, APIValidationError, ValueError):
        return context
    context["rules_validated"] = result["rules_validated"]
    context["warnings"] = result["warnings"]
    # Never send an unvalidated rate or estimate to the language model.
    if result["rules_validated"]:
        context["estimated_tax_zmw"] = str(result["estimated_tax"])
        context["rate_percent"] = str(result["rate_percent"])
    return context


# --- Grounded replies -------------------------------------------------------
# Every word the owner reads comes from a reviewed answer or from a sentence
# below, built from figures the server computed. A language model may only
# say which topic and which figures a question is about (ai.py).

OUT_OF_SCOPE = (
    "I can only help with your shop's records and reviewed tax topics. "
    "Try asking about your sales, stock or tax, or pick a topic below."
)
GREETING = "Hello. Ask me about your sales, stock or cash, or about tax. You can also pick a topic below."
FIGURES_IN_ENGLISH = "Shop figures are shown in English until their Nyanja wording has been reviewed."
MONTH_NAMES = (
    "january", "february", "march", "april", "may", "june", "july", "august",
    "september", "october", "november", "december",
)


def kwacha(value):
    """'2870.00' -> 'K2,870.00'."""
    return f"K{Decimal(str(value)):,.2f}"


def _sale_count(count):
    return "1 sale" if count == 1 else f"{count} sales"


def _month_label(month):
    """'2026-11' -> 'November 2026'."""
    year, number = month.split("-")
    return f"{MONTH_NAMES[int(number) - 1].title()} {year}"


def _previous_month(today):
    first = date(today.year, today.month, 1)
    last_month = first - timedelta(days=1)
    return f"{last_month:%Y-%m}"


def period_from_question(question, today):
    """The keyword fallback's reading of the period, when no AI reader is used."""
    text = (question or "").lower()
    if "last month" in text or "previous month" in text:
        return "last_month", ""
    if "today" in text:
        return "today", ""
    if "this year" in text or "year to date" in text:
        return "this_year", ""
    named = next((index for index, name in enumerate(MONTH_NAMES) if name in text), None)
    if named is not None:
        year = re.search(r"\b20\d{2}\b", text)
        month_year = int(year.group(0)) if year else (today.year if named + 1 <= today.month else today.year - 1)
        return "named_month", f"{month_year}-{named + 1:02d}"
    return "this_month", ""


def facts_from_question(question, history):
    """The keyword fallback's reading of which figures are asked for."""
    sections = requested_stats(question)
    if sections:
        return sections
    text = (question or "").strip().lower()
    if not re.search(r"\b(what about|how about|and|then|compared to|last month|yesterday|today)\b", text):
        return []
    for message in reversed(history or []):
        if message.get("role") == "user":
            earlier = requested_stats(message.get("content", ""))
            if earlier:
                return earlier
    return []


def sales_sentence(context, period, month, today):
    if period == "today":
        day = next((row for row in context.get("sales_by_day", []) if row["day"] == today.isoformat()), None)
        if not day:
            return "No sales have synced for today yet. Sales still on the phone appear after it syncs."
        return f"Synced sales today: {kwacha(day['total_zmw'])} from {_sale_count(day['sale_count'])}."
    if period == "this_year":
        return f"Synced sales so far this year: {kwacha(context['year_to_date_sales_zmw'])}."
    if period in ("last_month", "named_month"):
        wanted = _previous_month(today) if period == "last_month" else month
        row = next((row for row in context.get("sales_by_month", []) if row["month"] == wanted), None)
        if not row:
            return f"No synced sales in {_month_label(wanted)}."
        return f"Synced sales in {_month_label(wanted)}: {kwacha(row['total_zmw'])} from {_sale_count(row['sale_count'])}."
    total = Decimal(context.get("sales_counted_for_estimate_zmw", "0"))
    if total <= 0:
        return (
            f"No sales have synced for {context['sales_period']} yet. "
            "Sales still on the phone appear after it syncs."
        )
    this_month = next(
        (row for row in context.get("sales_by_month", []) if row["month"] == f"{today:%Y-%m}"), None
    )
    count = f" from {_sale_count(this_month['sale_count'])}" if this_month else ""
    sentence = f"Synced sales for {context['sales_period']}: {kwacha(total)}{count}."
    unverified = Decimal(context.get("unmatched_or_unverified_sales_zmw", "0"))
    if unverified > 0:
        sentence += f" {kwacha(unverified)} of that is not yet matched to a payment."
    return sentence


def stock_sentence(context):
    stock = context.get("stock") or {}
    if not stock.get("variant_count"):
        return "No stock has synced for this shop yet."
    low = [item for item in stock.get("items", []) if item["units_on_hand"] <= item["low_stock_level"]]
    if not low:
        sentence = f"Nothing is low on stock. {stock['units_on_hand']} units across {stock['variant_count']} items."
    else:
        names = ", ".join(
            f"{item['product']}{' (' + item['variant'] + ')' if item.get('variant') else ''}: {item['units_on_hand']} left"
            for item in low[:8]
        )
        more = f" and {len(low) - 8} more" if len(low) > 8 else ""
        sentence = f"Low or out of stock: {names}{more}."
    if stock.get("items_truncated"):
        sentence += " Only the 50 lowest items were checked."
    return sentence


def cash_sentence(context):
    closes = context.get("cash_closes", [])
    close = next((row for row in closes if row.get("counted_cash_zmw") is not None), None)
    if not close:
        return "No counted cash close has synced for this shop yet."
    variance = Decimal(close["variance_zmw"])
    difference = (
        "exactly as expected" if variance == 0
        else f"{kwacha(abs(variance))} {'more' if variance > 0 else 'less'} than expected"
    )
    return (
        f"Last cash count, {close['day']}: {kwacha(close['counted_cash_zmw'])} in the drawer, "
        f"{difference} ({kwacha(close['expected_drawer_cash_zmw'])})."
    )


def payments_sentence(context):
    rows = context.get("payments_this_period", [])
    if not rows:
        return "No payments have synced for this month yet."
    parts = [
        f"{row['method'].replace('_', ' ')}{' ' + row['provider'] if row.get('provider') else ''} "
        f"{kwacha(row['total_zmw'])} ({row['payment_count']})"
        for row in rows
    ]
    return f"Payments this month: {'; '.join(parts)}."


def _tax_period(context, period, month, today):
    periods = context.get("tax_periods", [])
    if period in ("last_month", "named_month"):
        label = _month_label(_previous_month(today) if period == "last_month" else month)
        return next((row for row in periods if row["period"] == label), None), label
    return (periods[0] if periods else None), None


def tax_paid_sentence(context, period, month, today):
    row, label = _tax_period(context, period, month, today)
    if not row:
        return f"No tax period has synced for {label or 'this shop'} yet."
    return f"Tax for {row['period']} is marked {'paid' if row['paid'] else 'not paid'}."


def tax_estimate_sentence(context, period, month, today):
    row, label = _tax_period(context, period, month, today)
    if row:
        return (
            f"The planning estimate for {row['period']} is {kwacha(row['estimated_tax_zmw'])}. "
            "This is not a ZRA assessment."
        )
    if label is None and context.get("estimated_tax_zmw"):
        return (
            f"The planning estimate for this month so far is {kwacha(context['estimated_tax_zmw'])}. "
            "This is not a ZRA assessment."
        )
    return f"No tax estimate has synced for {label or 'this shop'} yet."


def fact_sentences(context, facts, period, month, today):
    if not facts:
        return []
    if not context.get("available"):
        return ["I can't read this shop's synced records right now."]
    builders = {
        "sales": lambda: sales_sentence(context, period, month, today),
        "stock": lambda: stock_sentence(context),
        "cash": lambda: cash_sentence(context),
        "payments": lambda: payments_sentence(context),
        "tax_paid": lambda: tax_paid_sentence(context, period, month, today),
        "tax_estimate": lambda: tax_estimate_sentence(context, period, month, today),
    }
    return [builders[fact]() for fact in facts if fact in builders]


def answer_question(question, language, history, context, reader=None, today=None):
    """Build TaxMate's reply from reviewed content and server-computed figures.

    ``reader`` (ai.TaxMateReader) may say which topic, figures and period
    the question is about; without it, or when it fails, keyword matching
    decides. Either way the reply text is built here.
    Returns (match, score, payload).
    """
    today = today or timezone.localdate()
    candidates = list(ReviewedAnswer.objects.filter(is_reviewed=True))
    reading = None
    if reader is not None:
        try:
            reading = reader.understand(
                question=question,
                history=history,
                topics=[{"id": answer.id, "question": answer.question} for answer in candidates],
                today=today,
            )
        except Exception:  # noqa: BLE001 - an outage must never stop the reviewed answer
            # A provider outage must never stop the reviewed, offline-safe answer.
            reading = None

    keyword_match, score, payload = ask(question, language)
    if reading is not None:
        match = next((answer for answer in candidates if answer.id == reading["answer_id"]), None)
        if match is not None and match != keyword_match:
            payload = reviewed_payload(match, language)
            score = 0
        facts, period, month, kind = reading["facts"], reading["period"], reading["month"], reading["kind"]
    else:
        match = keyword_match
        facts = facts_from_question(question, history)
        period, month = period_from_question(question, today)
        kind = "guidance"

    parts = []
    notes = []
    if match is not None:
        parts.append(payload["answer"])
        if payload.get("language_note"):
            notes.append(payload["language_note"])
    figures = fact_sentences(context, facts, period, month, today)
    parts.extend(figures)
    if figures and language == "ny":
        notes.append(FIGURES_IN_ENGLISH)
    if not parts:
        parts.append({"out_of_scope": OUT_OF_SCOPE, "greeting": GREETING}.get(kind, NO_ANSWER))

    payload["answer"] = " ".join(parts)
    payload["answered"] = bool(match is not None or figures)
    payload["generated"] = False
    payload["understood_by_ai"] = reading is not None
    payload["language_note"] = " ".join(notes)
    # Topics to pick from only when TaxMate could not answer; an answered
    # question gets at most the reviewed answer's own related topics.
    if payload["answered"]:
        payload.pop("suggested_topics", None)
    elif not payload.get("suggested_topics"):
        payload["suggested_topics"] = [{"id": a.id, "question": a.question} for a in candidates[:5]]
    if match is None:
        payload.pop("related", None)
    selected = context_for_stats(context, facts, question) if figures else None
    if selected:
        payload["shop_context"] = selected
    else:
        payload.pop("shop_context", None)
    payload["data_notice"] = (
        "When AI reading is on, your question and recent chat are sent to an AI service so TaxMate can tell what you "
        "are asking. Your shop records are never sent. Every answer comes from reviewed guidance or your "
        "synced records. Never share passwords, PINs or TPINs."
    )
    return match, score, payload


def explain_estimate(estimate):
    """Plain-language explanation of an estimate and its assumptions (built from the stored figures)."""
    lines = [
        f"For {estimate.period_start:%d %b %Y} to {estimate.period_end:%d %b %Y} your recorded income was "
        f"K{estimate.verified_income + estimate.reported_income:,.2f}.",
        f"K{estimate.verified_income:,.2f} of it is verified (confirmed by matched mobile-money payments or a "
        f"balanced daily close). K{estimate.reported_income:,.2f} is trader-reported.",
        f"The estimate uses {estimate.rate_percent.normalize():f}% of K{estimate.basis_income:,.2f}, "
        f"which gives about K{estimate.estimated_tax:,.2f}.",
        f"It follows the rule set '{estimate.rule_set.name}' version {estimate.rule_set.version}.",
    ]
    if not estimate.rules_validated:
        lines.append("These rules have not been validated with ZRA yet, so please do not rely on the number.")
    lines.append("This is an estimate to help you plan and save. It is not a ZRA assessment.")
    return {
        "summary": " ".join(lines), "points": lines, "assumptions": estimate.assumptions,
        "warnings": estimate.warnings, "disclaimer": DISCLAIMER, "official_channel": DEFAULT_OFFICIAL_CHANNEL,
    }
