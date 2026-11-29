"""Write every branded email to a folder so the team can look at it in a browser.

The command sends nothing. It renders the same functions the app uses, with one
realistic sample owner, so a change to the design or the copy is visible before
it reaches an inbox:

    python manage.py preview_emails
    python manage.py preview_emails --open

The default output is ``backend/build/email-preview/`` (git-ignored).
"""

from __future__ import annotations

import webbrowser
from pathlib import Path
from typing import NamedTuple

from django.conf import settings
from django.core.management.base import BaseCommand

from apps.accounts.emails import render, render_text

NAME = "Elton Chiwala"
EMAIL = "elton@example.com"
PHONE = "+260 97 123 4567"
SHOP = "Chiwala Shoes"
STAFF = "Nomsa Phiri"
STAFF_PHONE = "+260 97 555 1122"
CODE = "482913"
WHEN = "28 Nov 2026 at 14:32 (Lusaka time)"


class Sample(NamedTuple):
    slug: str
    title: str
    description: str
    subject: str
    body: dict


SAMPLES = [
    Sample(
        "01-confirm-email",
        "Confirm your email",
        "Sent at sign-up and whenever the owner asks for a new code.",
        "Your StockSure confirmation code",
        {
            "preheader": "Use this code to finish setting up your shop. It expires in 10 minutes.",
            "eyebrow": "One last step",
            "heading": "Confirm your email",
            "paragraphs": [
                f"Hello {NAME},",
                "Enter this code in the StockSure app to finish creating your account.",
            ],
            "code": CODE,
            "details": [
                ("Email", EMAIL),
                ("Expires", "in 10 minutes"),
                ("Account", PHONE),
            ],
            "note": (
                "If you did not ask for this code, ignore this email. Never share it: anyone "
                "who has it can open your account."
            ),
        },
    ),
    Sample(
        "02-reset-password",
        "Set a new password",
        "Sent when the owner asks for a password reset code.",
        "Your StockSure password reset code",
        {
            "preheader": "Use this code to choose a new password. It expires in 10 minutes.",
            "eyebrow": "Password reset",
            "heading": "Set a new password",
            "paragraphs": [
                f"Hello {NAME},",
                "Enter this code in the StockSure app to choose a new password.",
            ],
            "code": CODE,
            "details": [
                ("Email", EMAIL),
                ("Expires", "in 10 minutes"),
                ("Account", PHONE),
            ],
            "note": (
                "If you did not ask to reset your password, ignore this email. Your password "
                "has not changed. Never share this code."
            ),
        },
    ),
    Sample(
        "03-password-changed",
        "Your password was changed",
        "A security notice after a password reset is confirmed.",
        "StockSure: your password was changed",
        {
            "preheader": "The password for your StockSure account was changed.",
            "eyebrow": "Account notice",
            "heading": "Your password was changed",
            "paragraphs": [
                f"Hello {NAME},",
                "The password for your StockSure account was changed.",
            ],
            "details": [("Email", EMAIL), ("When", WHEN)],
            "note": (
                "If this was you, there is nothing to do. If this was not you, reset your "
                "password in the app now and check your shop's records."
            ),
            "tone": "warning",
        },
    ),
    Sample(
        "04-app-pin-reset",
        "Your app PIN was reset",
        "A security notice after the phone PIN is reset.",
        "StockSure: your app PIN was reset",
        {
            "preheader": "The PIN that opens StockSure on your phone was reset.",
            "eyebrow": "Account notice",
            "heading": "Your app PIN was reset",
            "paragraphs": [
                f"Hello {NAME},",
                "The PIN that opens StockSure on your phone was reset.",
            ],
            "details": [("Phone", PHONE), ("When", WHEN)],
            "note": (
                "If this was you, open the app with your new PIN. If this was not you, reset "
                "your PIN again and check your shop's records."
            ),
            "tone": "warning",
        },
    ),
    Sample(
        "05-staff-added",
        "A staff member was added",
        "Sent to the owner when a staff member is added to the shop.",
        "StockSure: a staff member was added",
        {
            "preheader": f"{STAFF} can now record sales and count cash at {SHOP}.",
            "eyebrow": "Account notice",
            "heading": "A staff member was added",
            "paragraphs": [
                f"Hello {NAME},",
                f"{STAFF} ({STAFF_PHONE}) can now record sales and count cash at {SHOP}.",
            ],
            "details": [
                ("Staff", f"{STAFF} ({STAFF_PHONE})"),
                ("Shop", SHOP),
                ("When", WHEN),
            ],
            "note": (
                "Staff can record sales, see stock and selling prices, and count cash at "
                "closing. They cannot see buy prices, profit, discounts, tax or settings. If "
                "you did not add this person, reset their PIN in Settings straight away."
            ),
        },
    ),
    Sample(
        "06-staff-pin-reset",
        "A staff PIN was reset",
        "Sent to the owner when a staff member's PIN is replaced.",
        "StockSure: a staff PIN was reset",
        {
            "preheader": f"The PIN for {STAFF} was reset. They will choose a new one at sign-in.",
            "eyebrow": "Account notice",
            "heading": "A staff PIN was reset",
            "paragraphs": [
                f"Hello {NAME},",
                f"The PIN for {STAFF} ({STAFF_PHONE}) was reset. They will choose a new PIN "
                "the next time they sign in.",
            ],
            "details": [
                ("Staff", f"{STAFF} ({STAFF_PHONE})"),
                ("Shop", SHOP),
                ("When", WHEN),
            ],
            "note": (
                "If you did not do this, check your staff list in Settings. Only you can reset "
                "a staff PIN."
            ),
            "tone": "warning",
        },
    ),
]

INDEX = """<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>StockSure email previews</title>
<style>
  :root { --paper:#F5F0E6; --surface:#FBF8F2; --line:#D8CBB3; --ink:#1E1E1C;
          --muted:#6B655B; --blue:#2F6BFF; --blue-ink:#2559D9; --soft:#E4ECFF; }
  * { box-sizing:border-box; }
  body { margin:0; background:var(--paper); color:var(--ink);
         font:16px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",Tahoma,sans-serif; }
  main { max-width:1240px; margin:0 auto; padding:40px 20px 64px; }
  header { display:flex; align-items:baseline; justify-content:space-between; gap:16px; flex-wrap:wrap; }
  .brand { font-weight:700; letter-spacing:-.02em; font-size:22px; }
  .brand span { color:var(--blue-ink); }
  .muted { color:var(--muted); }
  .small { font-size:14px; }
  .note { background:var(--soft); border-radius:12px;
          padding:12px 16px; margin:20px 0 28px; font-size:14px; color:var(--blue-ink); }
  .grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(420px,1fr)); gap:28px; }
  .card { background:var(--surface); border:1px solid var(--line);
          border-radius:18px; padding:18px; }
  .card h2 { margin:0 0 4px; font-size:18px; letter-spacing:-.01em; }
  .card p { margin:0 0 14px; font-size:14px; color:var(--muted); }
  .links { display:flex; gap:14px; margin-bottom:12px; font-size:13px; }
  .links a { color:var(--blue-ink); text-underline-offset:3px; }
  iframe { width:100%; height:720px; border:1px solid var(--line); border-radius:12px; background:#fff; }
  footer { margin-top:36px; font-size:13px; color:var(--muted); }
  @media (max-width:520px) { .grid { grid-template-columns:1fr; } iframe { height:640px; } }
</style>
</head>
<body>
<main>
  <header>
    <div class="brand">Stock<span>Sure</span> email previews</div>
    <div class="muted small">Generated locally. Nothing was sent.</div>
  </header>
  <div class="note">These pages come from <code>apps/accounts/emails.py</code> and the account views.
  Edit the copy or the design there, run <code>python manage.py preview_emails</code> again, and reload.</div>
  <div class="grid">
__CARDS__
  </div>
  <footer>StockSure · Stock, sales and tax for your shop. The preview folder is git-ignored.</footer>
</main>
</body>
</html>
"""

CARD = """    <section class="card">
      <h2>__TITLE__</h2>
      <p>__DESCRIPTION__</p>
      <div class="links"><a href="__SLUG__.html">Open HTML</a><a href="__SLUG__.txt">Open text</a></div>
      <iframe src="__SLUG__.html" title="__TITLE__" loading="lazy"></iframe>
    </section>"""


class Command(BaseCommand):
    help = "Render every branded email to HTML and text for review. Sends nothing."

    def add_arguments(self, parser):
        parser.add_argument(
            "--out",
            default=None,
            help="Folder for the previews (default: backend/build/email-preview).",
        )
        parser.add_argument(
            "--open",
            action="store_true",
            help="Open the preview index in the default browser.",
        )

    def handle(self, *args, **options):
        out = Path(options["out"]) if options["out"] else settings.BASE_DIR / "build" / "email-preview"
        out.mkdir(parents=True, exist_ok=True)

        cards = []
        for sample in SAMPLES:
            (out / f"{sample.slug}.html").write_text(render(**sample.body), encoding="utf-8")
            (out / f"{sample.slug}.txt").write_text(render_text(**sample.body), encoding="utf-8")
            cards.append(
                CARD.replace("__TITLE__", sample.title)
                .replace("__DESCRIPTION__", sample.description)
                .replace("__SLUG__", sample.slug)
            )

        index = out / "index.html"
        index.write_text(INDEX.replace("__CARDS__", "\n".join(cards)), encoding="utf-8")

        self.stdout.write(self.style.SUCCESS(f"{len(SAMPLES)} email previews written to {out}"))
        self.stdout.write(f"Open {index} in a browser.")
        if options["open"]:
            webbrowser.open(index.as_uri())
