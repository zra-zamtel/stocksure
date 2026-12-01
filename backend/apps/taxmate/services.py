"""Reviewed tax guidance and shop data for TaxMate."""
from datetime import date
import re
from decimal import Decimal

from django.core.exceptions import ValidationError
from django.db.models import Sum
from django.utils import timezone
from rest_framework.exceptions import ValidationError as APIValidationError

from apps.tax import services as tax_services
from apps.tax.models import DISCLAIMER
from apps.sync.models import Sale as SyncedSale, Shop as SyncedShop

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

    context = {
        "available": True,
        "sales_period": f"{start:%d %b %Y} to {today:%d %b %Y}",
        "verified_sales_zmw": zmw(verified_total),
        "unmatched_or_unverified_sales_zmw": zmw(monthly_total - verified_total),
        "sales_counted_for_estimate_zmw": zmw(monthly_total),
        "year_to_date_sales_zmw": zmw(ytd_total),
        "unverified_sales_included": True,
        "sales_are_synced_records_only": True,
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

    question_tokens = tokens(question)
    asks_about_shop_data = bool(question_tokens & {
        "sale", "sales", "sell", "sold", "turnover", "record", "records", "verified",
        "synced", "reconciled", "estimate", "estimated", "taxpot", "income", "revenue",
        "earned", "earning", "made",
    })
    has_sales_data = bool(context.get("available") and (
        Decimal(context.get("sales_counted_for_estimate_zmw", "0")) > 0
        or Decimal(context.get("year_to_date_sales_zmw", "0")) > 0
    ))
    use_shop_data = asks_about_shop_data and context.get("available", False)
    fallback = payload.get("answer", NO_ANSWER)
    if use_shop_data:
        sales_note = (
            f"For {context['sales_period']}, I can see K{context['sales_counted_for_estimate_zmw']} "
            f"in synced sales, including K{context['unmatched_or_unverified_sales_zmw']} "
            "that are not yet verified."
            if has_sales_data else
            f"I can’t see any sales synced for {context['sales_period']} yet. If you recorded sales while offline, "
            "they’ll show here after the phone syncs."
        )
        fallback = f"{fallback} {sales_note}" if match else sales_note
        payload["answered"] = True
    if asks_about_shop_data:
        payload["shop_context"] = context
    payload["data_notice"] = (
        "If AI replies are enabled, your question and recent chat may be sent to Groq. "
        "Questions about shop data include aggregate synced sales totals, not item-level records. "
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
    if writer is None or not (match or asks_about_shop_data):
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
            shop_context=context if asks_about_shop_data else {"available": False},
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
