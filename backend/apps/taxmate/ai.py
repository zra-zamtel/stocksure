"""Server-only Groq adapter for TaxMate's conversational writing layer."""
import json
import logging
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

from django.conf import settings

logger = logging.getLogger(__name__)


class GroqTaxMateWriter:
    def write(self, *, question, language, history, reviewed_guidance, shop_context):
        api_key = getattr(settings, "GROQ_API_KEY", "").strip()
        if not api_key:
            return None

        instructions = (
            "You are TaxMate, a warm, practical assistant for small shop owners in Zambia. "
            "Reply naturally and specifically, in the requested language. Use short, plain sentences. "
            "Use only the supplied reviewed guidance and supplied StockSure facts. Never calculate or invent "
            "taxes, rates, deadlines, law, or figures. Use relevant supplied shop facts to ground a requested "
            "business answer, including a clear follow-up, but do not bring in unrelated records. If the data or reviewed guidance does not support an "
            "answer, say so kindly and direct tax decisions to ZRA. Do not claim synced sales include offline "
            "records. Do not volunteer statistics unless the current question or a clear follow-up asks about them; "
            "do not volunteer statistics just because they appear in recent conversation history. A stock item list may be truncated; never claim a product is absent if it is not listed. "
            "Do not repeat numeric figures; StockSure shows those separately. Never expose or guess "
            "personal information. Keep the answer concise. Return an object containing only a string field named answer."
        )
        user_data = {
            "language": language,
            "reviewed_guidance": reviewed_guidance,
            "shop_facts_from_backend": shop_context,
            "recent_conversation": history[-8:],
            "question": question,
        }
        body = {
            "model": settings.TAXMATE_GROQ_MODEL,
            "messages": [
                {"role": "system", "content": instructions},
                {"role": "user", "content": json.dumps(user_data, ensure_ascii=False)},
            ],
            "reasoning_effort": "low",
            "max_completion_tokens": 320,
            "response_format": {
                "type": "json_schema",
                "json_schema": {
                    "name": "taxmate_reply",
                    "strict": True,
                    "schema": {
                        "type": "object",
                        "properties": {"answer": {"type": "string"}},
                        "required": ["answer"],
                        "additionalProperties": False,
                    },
                },
            },
        }
        request = Request(
            "https://api.groq.com/openai/v1/chat/completions",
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
            detail = " Check the server's access to Groq." if exc.code == 403 else ""
            logger.warning(
                "TaxMate Groq request was rejected (HTTP %s, content type %s, request id %s).%s",
                exc.code,
                content_type,
                request_id,
                detail,
            )
            return None
        except (URLError, TimeoutError, OSError) as exc:
            logger.warning("TaxMate Groq request failed (%s).", type(exc).__name__)
            return None
        except json.JSONDecodeError:
            logger.warning("TaxMate Groq returned a non-JSON response.")
            # No credits, model entitlement, capacity, or network must never
            # break TaxMate's reviewed/backend-computed fallback response.
            return None

        try:
            content = data["choices"][0]["message"]["content"]
            answer = json.loads(content).get("answer", "").strip()
        except (KeyError, IndexError, TypeError, json.JSONDecodeError, AttributeError):
            logger.warning("TaxMate Groq response did not contain the expected answer format.")
            return None
        return answer[:1800] or None


def get_taxmate_writer():
    if not getattr(settings, "GROQ_API_KEY", "").strip():
        return None
    return GroqTaxMateWriter()
