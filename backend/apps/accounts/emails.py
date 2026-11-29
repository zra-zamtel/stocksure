"""Branded StockSure emails.

Every message goes out as plain text plus an HTML version in the app's look:
warm paper, charcoal ink, sand rules and one electric-blue accent. The mark and
wordmark are drawn with text, not images, so they survive image blocking and
never need a hosted asset.

The HTML uses tables and inline styles, because that is what email clients keep.
A small <style> block adds dark mode and a narrow-screen layout where the client
supports it; the light version is always the fallback.

Copy rules for this file and its callers: plain words, short sentences, second
person, no links. A code email is read on a phone at the counter, so the code is
the biggest thing on the page.
"""

from __future__ import annotations

from html import escape
from string import Template

from django.conf import settings
from django.core.mail import send_mail

# --- Brand tokens, shared with mobile/src/theme/tokens.ts --------------------
PAPER = "#F5F0E6"
SURFACE = "#FBF8F2"
BORDER = "#D8CBB3"
INK = "#1E1E1C"
MUTED = "#6B655B"
BLUE = "#2F6BFF"
BLUE_INK = "#2559D9"
BLUE_SOFT = "#E4ECFF"
BLUE_LINE = "#C9D8FF"
DANGER = "#B3261E"
DANGER_SOFT = "#FBEAE8"
WARNING = "#8A5A00"
WARNING_SOFT = "#FFF4DA"
SUCCESS = "#1E7A3C"
SUCCESS_SOFT = "#E6F4EA"

# Dark-mode counterparts. Gmail keeps the light version; Apple Mail, Outlook.com
# and the iOS mail app pick these up when the phone is in dark mode.
DARK_PAPER = "#141312"
DARK_SURFACE = "#1D1C1A"
DARK_BORDER = "#3B3833"
DARK_INK = "#F2EDE3"
DARK_MUTED = "#ABA396"
DARK_BLUE_INK = "#8FB1FF"
DARK_BLUE_SOFT = "#1B2540"
DARK_BLUE_LINE = "#2C3D63"
DARK_DANGER = "#FF8F87"
DARK_DANGER_SOFT = "#3A1D1A"
DARK_WARNING = "#F0C063"
DARK_WARNING_SOFT = "#33280F"
DARK_SUCCESS = "#71D49B"
DARK_SUCCESS_SOFT = "#14301F"

# Space Grotesk is the app's display face. It is loaded where the client allows
# it and falls back to the platform UI face everywhere else.
FONT = "'Space Grotesk', -apple-system, BlinkMacSystemFont, 'Segoe UI', Tahoma, sans-serif"
MONO = "'SFMono-Regular', Consolas, 'Liberation Mono', Menlo, monospace"

# background, ink, class
_TONES = {
    "info": (BLUE_SOFT, BLUE_INK, "ss-note-info"),
    "warning": (WARNING_SOFT, WARNING, "ss-note-warning"),
    "danger": (DANGER_SOFT, DANGER, "ss-note-danger"),
    "success": (SUCCESS_SOFT, SUCCESS, "ss-note-success"),
}

_CSS = Template(
    """
    @import url('https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@400;500;700&display=swap');
    :root { color-scheme: light dark; supported-color-schemes: light dark; }
    @media (max-width: 480px) {
      .ss-card { padding: 26px 20px !important; }
      .ss-h1 { font-size: 25px !important; }
      .ss-code-digits { font-size: 30px !important; letter-spacing: 7px !important; padding-left: 7px !important; }
    }
    @media (prefers-color-scheme: dark) {
      .ss-body, .ss-page { background: $DARK_PAPER !important; }
      .ss-card { background: $DARK_SURFACE !important; border-color: $DARK_BORDER !important; }
      .ss-mark { background: $DARK_INK !important; color: $DARK_PAPER !important; }
      .ss-word { color: $DARK_INK !important; }
      .ss-word-sure, .ss-eyebrow, .ss-code-digits, .ss-code-hint { color: $DARK_BLUE_INK !important; }
      .ss-h1, .ss-p, .ss-closing, .ss-detail-value, .ss-footer-brand { color: $DARK_INK !important; }
      .ss-detail-label, .ss-footer { color: $DARK_MUTED !important; }
      .ss-details, .ss-detail-row td { border-color: $DARK_BORDER !important; }
      .ss-code { background: $DARK_BLUE_SOFT !important; border-color: $DARK_BLUE_LINE !important; }
      .ss-note-info { background: $DARK_BLUE_SOFT !important; color: $DARK_BLUE_INK !important; }
      .ss-note-warning { background: $DARK_WARNING_SOFT !important; color: $DARK_WARNING !important; }
      .ss-note-danger { background: $DARK_DANGER_SOFT !important; color: $DARK_DANGER !important; }
      .ss-note-success { background: $DARK_SUCCESS_SOFT !important; color: $DARK_SUCCESS !important; }
    }
    """
).substitute(
    DARK_PAPER=DARK_PAPER,
    DARK_SURFACE=DARK_SURFACE,
    DARK_BORDER=DARK_BORDER,
    DARK_INK=DARK_INK,
    DARK_MUTED=DARK_MUTED,
    DARK_BLUE_INK=DARK_BLUE_INK,
    DARK_BLUE_SOFT=DARK_BLUE_SOFT,
    DARK_BLUE_LINE=DARK_BLUE_LINE,
    DARK_WARNING=DARK_WARNING,
    DARK_WARNING_SOFT=DARK_WARNING_SOFT,
    DARK_DANGER=DARK_DANGER,
    DARK_DANGER_SOFT=DARK_DANGER_SOFT,
    DARK_SUCCESS=DARK_SUCCESS,
    DARK_SUCCESS_SOFT=DARK_SUCCESS_SOFT,
)


def _preheader(text: str | None) -> str:
    """Inbox preview text, hidden in the body. Padded so body copy cannot leak in."""
    if not text:
        return ""
    padding = "&#8199;&#65279;" * 60
    return (
        '<div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;'
        f'opacity:0;overflow:hidden;mso-hide:all;color:{PAPER};">{escape(text)}{padding}</div>'
    )


def _brand() -> str:
    return (
        '<table role="presentation" cellpadding="0" cellspacing="0" border="0">'
        "<tr>"
        '<td width="42" height="42" align="center" valign="middle" class="ss-mark" '
        f'style="width:42px;height:42px;background:{INK};border-radius:12px;'
        f'font:700 25px/42px {FONT};color:#FFFFFF;text-align:center;mso-line-height-rule:exactly;">'
        f'S<span style="color:{BLUE};">.</span></td>'
        '<td class="ss-word" '
        f'style="padding-left:12px;font:700 23px/42px {FONT};color:{INK};letter-spacing:-0.02em;">'
        f'Stock<span class="ss-word-sure" style="color:{BLUE_INK};">Sure</span></td>'
        "</tr></table>"
    )


def _paragraphs(paragraphs: list[str]) -> str:
    return "".join(
        f'<p class="ss-p" style="margin:0 0 14px;font:400 16px/1.6 {FONT};color:{INK};">'
        f"{escape(p)}</p>"
        for p in paragraphs
    )


def _code_block(code: str) -> str:
    return (
        '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" '
        'style="margin:6px 0 20px;">'
        "<tr>"
        '<td class="ss-code" align="center" '
        f'style="background:{BLUE_SOFT};border:1px solid {BLUE_LINE};border-radius:14px;'
        'padding:20px 12px;text-align:center;">'
        f'<div class="ss-code-digits" style="font:700 34px/1.1 {MONO};letter-spacing:9px;'
        f'padding-left:9px;color:{BLUE_INK};mso-line-height-rule:exactly;">{escape(code)}</div>'
        f'<div class="ss-code-hint" style="margin-top:8px;font:400 12px/1.4 {FONT};'
        f'color:{BLUE_INK};letter-spacing:0.02em;">Type this code in the app</div>'
        "</td></tr></table>"
    )


def _details(details: list[tuple[str, str]] | None) -> str:
    if not details:
        return ""
    rows = "".join(
        '<tr class="ss-detail-row">'
        f'<td class="ss-detail-label" style="padding:10px 12px 10px 0;border-bottom:1px solid {BORDER};'
        f'font:400 13px/1.4 {FONT};color:{MUTED};width:38%;vertical-align:top;">{escape(label)}</td>'
        f'<td class="ss-detail-value" style="padding:10px 0;border-bottom:1px solid {BORDER};'
        f'font:600 14px/1.4 {FONT};color:{INK};text-align:right;vertical-align:top;">'
        f"{escape(value)}</td>"
        "</tr>"
        for label, value in details
    )
    return (
        '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" '
        f'class="ss-details" style="margin:2px 0 20px;border-top:1px solid {BORDER};'
        'border-collapse:collapse;">'
        f"{rows}</table>"
    )


def _note(note: str | None, tone: str) -> str:
    if not note:
        return ""
    background, ink, tone_class = _TONES.get(tone, _TONES["info"])
    return (
        '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" '
        'style="margin:2px 0 0;">'
        "<tr>"
        f'<td class="ss-note {tone_class}" '
        f'style="background:{background};border-radius:12px;'
        f'padding:14px 16px;font:400 14px/1.55 {FONT};color:{ink};">{escape(note)}</td>'
        "</tr></table>"
    )


def render(
    heading: str,
    paragraphs: list[str],
    code: str | None = None,
    note: str | None = None,
    *,
    eyebrow: str | None = None,
    preheader: str | None = None,
    details: list[tuple[str, str]] | None = None,
    closing: str | None = "The StockSure team",
    tone: str = "info",
) -> str:
    """The HTML body. Every piece of caller text is escaped; nothing takes raw HTML."""
    eyebrow_html = (
        f'<div class="ss-eyebrow" style="margin:0 0 10px;font:700 11px/1.4 {FONT};'
        f'letter-spacing:0.16em;text-transform:uppercase;color:{BLUE_INK};">{escape(eyebrow)}</div>'
        if eyebrow
        else ""
    )
    closing_html = (
        f'<p class="ss-closing" style="margin:22px 0 0;font:400 15px/1.5 {FONT};color:{MUTED};">'
        f"&mdash; {escape(closing)}</p>"
        if closing
        else ""
    )

    return (
        "<!doctype html>"
        '<html lang="en">'
        "<head>"
        '<meta charset="utf-8">'
        '<meta name="viewport" content="width=device-width,initial-scale=1">'
        '<meta name="x-apple-disable-message-reformatting">'
        '<meta name="format-detection" content="telephone=no,address=no,email=no,date=no,url=no">'
        f"<title>{escape(heading)}</title>"
        f"<style>{_CSS}</style>"
        "</head>"
        f'<body class="ss-body" style="margin:0;padding:0;background:{PAPER};">'
        f"{_preheader(preheader)}"
        f'<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" '
        f'class="ss-page" style="background:{PAPER};">'
        '<tr><td align="center" style="padding:36px 16px 44px;">'
        '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" '
        'class="ss-shell" style="max-width:560px;">'
        f'<tr><td style="padding:0 4px 20px;">{_brand()}</td></tr>'
        f'<tr><td class="ss-card" style="background:{SURFACE};border:1px solid {BORDER};'
        f'border-radius:18px;padding:32px 30px;">'
        f"{eyebrow_html}"
        f'<h1 class="ss-h1" style="margin:0 0 16px;font:700 28px/1.22 {FONT};'
        f'letter-spacing:-0.02em;color:{INK};">{escape(heading)}</h1>'
        f"{_paragraphs(paragraphs)}"
        f"{_code_block(code) if code else ''}"
        f"{_details(details)}"
        f"{_note(note, tone)}"
        f"{closing_html}"
        "</td></tr>"
        '<tr><td style="padding:22px 8px 0;text-align:center;">'
        f'<div class="ss-footer" style="font:400 12px/1.65 {FONT};color:{MUTED};">'
        f'<span class="ss-footer-brand" style="font:700 13px/1.65 {FONT};color:{INK};">StockSure</span><br>'
        "Stock, sales and tax for your shop<br>"
        "This is an automatic email. Replies are not read."
        "</div></td></tr>"
        "</table></td></tr></table></body></html>"
    )


def render_text(
    heading: str,
    paragraphs: list[str],
    code: str | None = None,
    note: str | None = None,
    *,
    eyebrow: str | None = None,
    preheader: str | None = None,
    details: list[tuple[str, str]] | None = None,
    closing: str | None = "The StockSure team",
    tone: str = "info",
) -> str:
    """The plain-text alternative. Same order as the HTML, no markup and no links."""
    lines: list[str] = []
    if eyebrow:
        lines += [eyebrow.upper(), ""]
    lines += [heading, ""]
    lines += [f"{p}\n" for p in paragraphs]
    if code:
        lines += [f"    {code}", "", "Type this code in the app.", ""]
    if details:
        lines += [f"{label}: {value}" for label, value in details]
        lines += [""]
    if note:
        lines += [note, ""]
    if closing:
        lines += [f"— {closing}", ""]
    lines += [
        "-- ",
        "StockSure",
        "Stock, sales and tax for your shop",
        "This is an automatic email. Replies are not read.",
    ]
    return "\n".join(lines).rstrip() + "\n"


def send_branded(
    to: str,
    subject: str,
    heading: str,
    paragraphs: list[str],
    code: str | None = None,
    note: str | None = None,
    *,
    eyebrow: str | None = None,
    preheader: str | None = None,
    details: list[tuple[str, str]] | None = None,
    closing: str | None = "The StockSure team",
    tone: str = "info",
) -> None:
    """Send one branded email: a plain-text part and an HTML part built from the same copy."""
    send_mail(
        subject=subject,
        message=render_text(
            heading,
            paragraphs,
            code=code,
            note=note,
            eyebrow=eyebrow,
            preheader=preheader,
            details=details,
            closing=closing,
            tone=tone,
        ),
        from_email=settings.DEFAULT_FROM_EMAIL,
        recipient_list=[to],
        html_message=render(
            heading,
            paragraphs,
            code=code,
            note=note,
            eyebrow=eyebrow,
            preheader=preheader,
            details=details,
            closing=closing,
            tone=tone,
        ),
        fail_silently=False,
    )
