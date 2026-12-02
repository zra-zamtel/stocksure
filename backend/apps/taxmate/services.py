"""Reviewed tax guidance and shop data for TaxMate."""
from datetime import date, timedelta
import re
from decimal import Decimal

from django.core.exceptions import ValidationError
from django.db.models import Count, Sum
from django.db.models.functions import TruncDate, TruncMonth
from django.utils import timezone
from rest_framework.exceptions import ValidationError as APIValidationError

from apps.tax import services as tax_services
from apps.tax.models import DISCLAIMER
from apps.sync.models import (
    Payment as SyncedPayment,
    ProductVariant as SyncedVariant,
    Reconciliation as SyncedReconciliation,
    Sale as SyncedSale,
    Shop as SyncedShop,
    TaxPeriod as SyncedTaxPeriod,
)

from .models import DEFAULT_OFFICIAL_CHANNEL, ReviewedAnswer

STOPWORDS = {
    "a", "an", "the", "is", "are", "do", "does", "i", "my", "me", "we", "our", "you", "your", "to", "of",
    "for", "in", "on", "and", "or", "it", "this", "that", "what", "how", "when", "can", "should", "will",
    "be", "by", "with", "about", "if", "as", "at", "so", "need", "have", "get",
}
ANSWER_SCORE = 3
RELATED_SCORE = 2

NO_ANSWER = (
    "I can help with synced sales and reviewed tax topics. Try rephrasing your question around one of those."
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
    if has_sales and (metric or words & {"looking", "made", "sold"} or re.search(r"\bhow are (my )?sales\b", text)): sections.append("sales")
    if has_stock and (metric or words & {"low", "out"}): sections.append("stock")
    if has_cash and (metric or words & {"counted", "variance"}): sections.append("cash")
    if has_payment and (metric or words & {"mtn", "airtel", "zamtel", "provider", "network"}): sections.append("payments")
    if has_tax and words & {"paid", "status"}: sections.append("tax_paid")
    if has_tax and (words & {"estimate", "estimated", "due", "owing", "owe", "turnover"} or (metric and "paid" not in words)):
        sections.append("tax_estimate")
    return sections


def context_sections_for_question(question, history=()):
    """Choose relevant facts for Groq without deciding which figures to display."""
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
            if key in context: selected[key] = context[key]
    if "stock" in sections: selected["stock"] = context.get("stock")
    if "cash" in sections:
        for key in ("cash_sales_this_period_zmw", "cash_closes"):
            if key in context: selected[key] = context[key]
    if "payments" in sections:
        for key in ("payments_this_period", "payments_by_month"):
            if key in context: selected[key] = context[key]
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
    use_ny = language == "ny" and bool(best.answer_ny)
    related = [a for s, a in scored[1:4] if s >= RELATED_SCORE]
    note = ""
    if language == "ny" and not use_ny:
        note = "The Nyanja version of this answer has not been reviewed yet, so it is shown in English."
    return best, best_score, {
        **base, "answered": True, "id": best.id, "category": best.category, "question": best.question,
        "answer": best.answer_ny if use_ny else best.answer_en,
        "language": "ny" if use_ny else "en", "language_note": note,
        "reviewed_on": best.reviewed_on, "official_channel": best.official_channel,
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
    variants = SyncedVariant.objects.filter(shop=sync_shop).annotate(on_hand=Sum("movements__quantity_change"))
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


def conversational_answer(question, language, history, match, payload, context):
    """Use an LLM only to phrase reviewed guidance and trusted facts; fall back offline."""
    from .ai import get_taxmate_writer

    sections = requested_stats(question)
    selected_context = context_for_stats(context, sections, question)
    relevant_sections = context_sections_for_question(question, history)
    ai_context = context_for_stats(context, list(dict.fromkeys([*relevant_sections, *sections])), question)
    use_shop_data = bool(selected_context)
    has_sales_data = bool(context.get("available") and (
        Decimal(context.get("sales_counted_for_estimate_zmw", "0")) > 0
        or Decimal(context.get("year_to_date_sales_zmw", "0")) > 0
    ))
    fallback = payload.get("answer", NO_ANSWER)
    if use_shop_data:
        notes = []
        if "sales" in sections:
            if has_sales_data:
                notes.append(
                    f"For {context['sales_period']}, synced sales total K{context['sales_counted_for_estimate_zmw']}, "
                    f"including K{context['unmatched_or_unverified_sales_zmw']} not yet verified."
                )
            else:
                notes.append(f"I can’t see sales synced for {context['sales_period']} yet. Offline sales will appear after sync.")
        if "stock" in sections:
            stock = context.get("stock", {})
            items = ", ".join(f"{item['product']}: {item['units_on_hand']}" for item in stock.get("items", [])[:5])
            notes.append(
                f"Synced stock shows {stock.get('units_on_hand', 0)} units across {stock.get('variant_count', 0)} variants; "
                f"{stock.get('low_or_out_of_stock_variants', 0)} are low or out of stock."
                + (f" A few items: {items}." if items else "")
            )
        if "cash" in sections:
            closes = context.get("cash_closes", [])
            if closes and closes[0].get("counted_cash_zmw") is not None:
                close = closes[0]
                notes.append(
                    f"On {close['day']}, counted drawer cash was K{close['counted_cash_zmw']} and expected cash was "
                    f"K{close['expected_drawer_cash_zmw']} (difference K{close['variance_zmw']}). "
                    f"Cash payments this period total K{context.get('cash_sales_this_period_zmw', '0.00')}; drawer cash "
                    "also includes the opening float and other movements."
                )
            else:
                notes.append("I don’t see a counted cash close synced for this shop yet.")
        if "payments" in sections:
            rows = context.get("payments_this_period", [])
            if rows:
                methods = ", ".join(f"{row['method']}" + (f" ({row['provider']})" if row.get("provider") else "") for row in rows)
                notes.append(f"Recorded payment methods this period include {methods}.")
            else:
                notes.append("I don’t see payments synced for this period yet.")
        if "tax_paid" in sections:
            periods = context.get("tax_periods", [])
            if periods:
                period = periods[0]
                notes.append(f"Synced tax status: {period['period']} marked {'paid' if period['paid'] else 'not paid'}.")
            else:
                notes.append("I don’t see a tax period synced for this shop yet.")
        if "tax_estimate" in sections:
            periods = context.get("tax_periods", [])
            if periods:
                period = periods[0]
                notes.append(f"The stored planning estimate for {period['period']} is K{period['estimated_tax_zmw']}; this is not a ZRA assessment.")
            elif context.get("estimated_tax_zmw"):
                notes.append(f"The current planning estimate is K{context['estimated_tax_zmw']}; this is not a ZRA assessment.")
            else:
                notes.append("I don’t see a tax estimate synced for this shop yet.")
        facts = " ".join(notes)
        fallback = f"{fallback} {facts}" if match else facts
        payload["answered"] = True
    if selected_context:
        payload["shop_context"] = selected_context
    payload["data_notice"] = (
        "If AI replies are enabled, your question and recent chat may be sent to Groq. "
        "Only shop facts relevant to a question asking for them are included: synced sales and payment summaries, product stock levels, cash-close and tax-period facts. "
        "Unsynced sales are not included. Never share passwords, PINs or TPINs."
    )

    # Preserve the review rule: do not translate tax guidance into Nyanja until
    # its Nyanja version has itself been reviewed.
    if language == "ny" and not (match and match.answer_ny):
        payload["language_note"] = (
            "TaxMate's AI wording has not been reviewed in Nyanja yet, so this reply is shown in English."
        )
        return payload

    writer = get_taxmate_writer()
    if writer is None:
        return payload
    try:
        answer = writer.write(
            question=question,
            language=language,
            history=history,
            reviewed_guidance=(
                {"question": match.question, "answer": match.answer_ny if language == "ny" and match.answer_ny else match.answer_en,
                 "official_channel": match.official_channel}
                if match else None
            ),
            shop_context=ai_context if ai_context else {"available": False},
        )
    except Exception:
        # A provider outage must never prevent the reviewed, offline-safe answer.
        return payload
    # Keep numeric figures in the server-rendered fact card, never in free-form
    # model prose where a generated number could be misread as authoritative.
    if answer and not re.search(r"\d", answer):
        payload["answer"] = answer
        payload["generated"] = True
    return payload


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
