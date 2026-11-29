import re
import tempfile
from datetime import UTC, datetime
from io import StringIO
from pathlib import Path
from unittest.mock import patch

from django.core import mail
from django.core.management import call_command
from django.test import TestCase
from django.utils import timezone

from apps.accounts.emails import render, render_text, send_branded
from apps.accounts.management.commands.preview_emails import SAMPLES
from apps.accounts.models import User
from apps.accounts.views import notify_account_change
from config.lambda_jobs import _smtp_check

# The app's plain-language sweep uses "tax on sales", "tax number" and
# "backup" (see docs/i18n/ny-review.md). The emails should not bring the old
# jargon back.
BANNED_WORDS = ["turnover tax", "variance", "reconcile", "opening float", "TPIN", "sync"]


class EmailRenderTests(TestCase):
    def test_html_has_preheader_code_details_and_no_links(self):
        html = render(
            "Confirm your email",
            ["Hello Elton,", "Enter this code in the StockSure app."],
            code="482913",
            preheader="Use this code to finish setting up your shop.",
            eyebrow="One last step",
            details=[("Email", "elton@example.com"), ("Expires", "in 10 minutes")],
            note="Never share this code.",
        )

        self.assertIn("Use this code to finish setting up your shop.", html)
        self.assertIn("482913", html)
        self.assertIn("elton@example.com", html)
        self.assertIn("One last step", html)
        self.assertIn("prefers-color-scheme: dark", html)
        self.assertIn("Space Grotesk", html)
        self.assertNotIn("<a ", html)
        # The only URL is the optional web-font import in <style>; the body
        # itself must not contain a link.
        body = re.sub(r"<style>.*?</style>", "", html, flags=re.DOTALL)
        self.assertNotIn("://", body)

    def test_caller_text_is_escaped_everywhere(self):
        html = render(
            "Confirm <script>alert(1)</script>",
            ["Hello <b>Elton</b>"],
            code="<123>",
            note="<img src=x>",
            eyebrow="<eyebrow>",
            details=[("<label>", "<value>")],
        )

        self.assertNotIn("<script>", html)
        self.assertNotIn("<b>", html)
        self.assertNotIn("<img", html)
        self.assertIn("&lt;script&gt;", html)
        self.assertIn("&lt;123&gt;", html)
        self.assertIn("&lt;label&gt;", html)

    def test_text_version_is_plain_and_carries_the_code(self):
        text = render_text(
            "Confirm your email",
            ["Hello Elton,", "Enter this code in the StockSure app."],
            code="482913",
            details=[("Email", "elton@example.com")],
            note="Never share this code.",
        )

        self.assertIn("482913", text)
        self.assertIn("Email: elton@example.com", text)
        self.assertNotIn("<", text)
        self.assertNotIn("://", text)

    def test_details_and_note_are_optional(self):
        html = render("Hello", ["Body"])

        self.assertNotIn('class="ss-details"', html)
        self.assertNotIn('class="ss-note ', html)

    def test_send_branded_sends_text_and_html_from_the_same_copy(self):
        send_branded(
            to="elton@example.com",
            subject="Your StockSure confirmation code",
            heading="Confirm your email",
            paragraphs=["Hello Elton,"],
            code="482913",
        )

        self.assertEqual(len(mail.outbox), 1)
        message = mail.outbox[0]
        self.assertEqual(message.to, ["elton@example.com"])
        self.assertIn("482913", message.body)
        self.assertEqual(len(message.alternatives), 1)
        html, mimetype = message.alternatives[0]
        self.assertEqual(mimetype, "text/html")
        self.assertIn("482913", html)


class AccountNoticeTests(TestCase):
    def setUp(self):
        self.user = User.objects.create_user(
            "0971234567",
            "correct horse battery",
            full_name="Elton Chiwala",
            email="elton@example.com",
        )
        self.user.email_verified_at = timezone.now()
        self.user.save(update_fields=["email_verified_at"])

    def test_notice_uses_lusaka_time_and_the_warning_panel(self):
        fixed = datetime(2026, 11, 28, 12, 32, tzinfo=UTC)
        with patch("django.utils.timezone.now", return_value=fixed):
            notify_account_change(
                self.user,
                "your password was changed",
                "The password for your StockSure account was changed.",
                details=[("Email", self.user.email)],
                tone="warning",
            )

        message = mail.outbox[0]
        self.assertIn("14:32", message.body)
        self.assertIn("Lusaka time", message.body)
        self.assertIn("If this was not you", message.body)
        html = message.alternatives[0][0]
        self.assertIn("ss-note-warning", html)

    def test_unconfirmed_email_gets_no_notice(self):
        self.user.email_verified_at = None
        self.user.save(update_fields=["email_verified_at"])

        notify_account_change(self.user, "your password was changed", "The password changed.")

        self.assertEqual(len(mail.outbox), 0)


class SmtpCheckTests(TestCase):
    def test_smtp_check_sends_the_branded_email(self):
        result = _smtp_check({"to": "owner@example.com"})

        self.assertTrue(result["ok"])
        message = mail.outbox[0]
        self.assertEqual(message.subject, "StockSure email check")
        self.assertEqual(message.to, ["owner@example.com"])
        self.assertIn("Email delivery works", message.body)
        self.assertEqual(len(message.alternatives), 1)
        self.assertIn("Email delivery works", message.alternatives[0][0])


class PreviewCommandTests(TestCase):
    def test_writes_every_email_and_an_index(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            call_command("preview_emails", out=str(out), stdout=StringIO())

            names = {path.name for path in out.iterdir()}
            self.assertIn("index.html", names)
            self.assertIn("01-confirm-email.html", names)
            self.assertIn("01-confirm-email.txt", names)
            self.assertIn("06-staff-pin-reset.html", names)
            self.assertEqual(len(list(out.glob("*.html"))), len(SAMPLES) + 1)
            self.assertIn("StockSure", (out / "index.html").read_text(encoding="utf-8"))

    def test_every_sample_has_a_short_subject_and_a_preheader(self):
        for sample in SAMPLES:
            self.assertLessEqual(len(sample.subject), 70, sample.slug)
            self.assertTrue(sample.body.get("preheader"), sample.slug)
            self.assertTrue(sample.body.get("eyebrow"), sample.slug)

    def test_preview_copy_avoids_the_words_the_app_swept_out(self):
        for sample in SAMPLES:
            text = render_text(**sample.body).lower()
            for word in BANNED_WORDS:
                self.assertNotRegex(text, rf"\b{re.escape(word)}\b", f"{sample.slug} uses {word!r}")
