"""Server-only AI adapter: TaxMate's question reader (Groq by default).

Groq never writes TaxMate's reply. It reads the owner's message (and the
recent chat, for follow-ups like "what about last month?") and says what is
being asked: which reviewed topic answers it, which of the shop's own records
it is about, and for which period. The server then builds every word of the
reply from reviewed content and figures it computed itself (services.py), so
nothing the owner reads comes from free-form model text.

Groq sees the question, the recent chat and the titles of the reviewed topics.
It never sees the shop's records.

Any OpenAI-compatible chat completions endpoint works: set TAXMATE_AI_URL,
TAXMATE_AI_API_KEY and TAXMATE_AI_MODEL (for example Vercel AI Gateway).
"""
import json
import logging
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

from django.conf import settings

logger = logging.getLogger(__name__)

KINDS = ("guidance", "shop_facts", "guidance_and_facts", "greeting", "out_of_scope", "unclear")
FACTS = ("sales", "stock", "cash", "payments", "tax_paid", "tax_estimate")
PERIODS = ("this_month", "last_month", "named_month", "today", "this_year")

INSTRUCTIONS = (
    "You read messages sent to TaxMate, an assistant inside StockSure, a shop app for small shops in Zambia. "
    "Do not answer the message. Only say what it asks for. Messages may be in English or Nyanja.\n"
    "- answer_id: the id of the reviewed topic that directly answers the message, or 0 if none does. "
    "Pick a topic only when it answers what was asked, not when it merely shares a word.\n"
    "- facts: which of the owner's own shop records the message asks to see or check: sales, stock, cash "
    "(drawer counts), payments (cash or mobile money), tax_paid (whether tax was marked paid), tax_estimate "
    "(the shop's tax estimate). Empty when it asks about none, for example when it asks what a term means.\n"
    "- Use the recent conversation to resolve follow-ups: 'what about last month?' after a sales question "
    "asks for sales.\n"
    "- period: this_month unless the message names another. named_month needs month as YYYY-MM.\n"
    "- kind: guidance (a tax or record-keeping question), shop_facts (the shop's own records), "
    "guidance_and_facts (both), greeting, out_of_scope (unrelated to shops, records or tax), "
    "or unclear."
)

SCHEMA = {
    "type": "object",
    "properties": {
        "in_english": {"type": "string"},
        "kind": {"type": "string", "enum": list(KINDS)},
        "answer_id": {"type": "integer"},
        "facts": {"type": "array", "items": {"type": "string", "enum": list(FACTS)}},
        "period": {"type": "string", "enum": list(PERIODS)},
        "month": {"type": "string"},
    },
    "required": ["in_english", "kind", "answer_id", "facts", "period", "month"],
    "additionalProperties": False,
}


class TaxMateReader:
    def __init__(self, *, url=None, api_key=None, model=None):
        self.url = url or settings.TAXMATE_AI_URL
        self.api_key = (api_key if api_key is not None else settings.TAXMATE_AI_API_KEY).strip()
        self.model = model or settings.TAXMATE_AI_MODEL

    def understand(self, *, question, history, topics, today):
        """Return what the message asks for, or None when the provider is unavailable.

        ``topics`` is a list of {"id", "question"} for reviewed answers.
        """
        api_key = self.api_key
        if not api_key:
            return None
        user_data = {
            "today": today.isoformat(),
            "reviewed_topics": topics,
            "recent_conversation": history[-8:],
            "message": question,
        }
        body = {
            "model": self.model,
            "messages": [
                {"role": "system", "content": INSTRUCTIONS},
                {"role": "user", "content": json.dumps(user_data, ensure_ascii=False)},
            ],
            "max_completion_tokens": 2000,
            "response_format": {
                "type": "json_schema",
                "json_schema": {"name": "taxmate_reading", "strict": True, "schema": SCHEMA},
            },
        }
        if "gpt-oss" in self.model:
            # gpt-oss reasons before answering; a light pass is enough to read a question.
            body["reasoning_effort"] = "low"
        request = Request(
            self.url,
            data=json.dumps(body).encode("utf-8"),
            headers={
                "Authorization": f"Bearer {api_key}",
                "Content-Type": "application/json",
                "User-Agent": "StockSure-TaxMate/1.0",
            },
            method="POST",
        )
        try:
            with urlopen(request, timeout=15) as response:
                data = json.loads(response.read())
        except HTTPError as exc:
            # Keep provider diagnostics useful without logging credentials,
            # user questions, business context, or an untrusted response body.
            content_type = exc.headers.get("Content-Type", "unknown") if exc.headers else "unknown"
            request_id = exc.headers.get("x-request-id", "unavailable") if exc.headers else "unavailable"
            detail = " Check the server's access to the AI provider." if exc.code == 403 else ""
            logger.warning(
                "TaxMate AI request was rejected (HTTP %s, content type %s, request id %s).%s",
                exc.code,
                content_type,
                request_id,
                detail,
            )
            return None
        except (URLError, TimeoutError, OSError) as exc:
            logger.warning("TaxMate AI request failed (%s).", type(exc).__name__)
            return None
        except json.JSONDecodeError:
            logger.warning("TaxMate AI returned a non-JSON response.")
            return None

        try:
            reading = json.loads(data["choices"][0]["message"]["content"])
        except (KeyError, IndexError, TypeError, json.JSONDecodeError):
            logger.warning("TaxMate AI response did not contain the expected reading.")
            return None
        return clean_reading(reading, {topic["id"] for topic in topics})


def clean_reading(reading, topic_ids):
    """Keep only values the server knows; anything else is dropped, never trusted."""
    if not isinstance(reading, dict):
        return None
    kind = reading.get("kind") if reading.get("kind") in KINDS else "unclear"
    answer_id = reading.get("answer_id")
    answer_id = answer_id if isinstance(answer_id, int) and answer_id in topic_ids else None
    facts = [fact for fact in reading.get("facts") or [] if fact in FACTS]
    period = reading.get("period") if reading.get("period") in PERIODS else "this_month"
    month = reading.get("month") if isinstance(reading.get("month"), str) else ""
    if period == "named_month" and not _is_month(month):
        period, month = "this_month", ""
    return {
        "kind": kind,
        "answer_id": answer_id,
        "facts": list(dict.fromkeys(facts)),
        "period": period,
        "month": month if period == "named_month" else "",
    }


def _is_month(value):
    parts = value.split("-")
    return (
        len(parts) == 2 and len(parts[0]) == 4 and parts[0].isdigit()
        and parts[1].isdigit() and 1 <= int(parts[1]) <= 12
    )


# Older name, kept for imports and tests written before other providers.
GroqTaxMateReader = TaxMateReader


def get_taxmate_reader():
    reader = TaxMateReader()
    return reader if reader.api_key else None
