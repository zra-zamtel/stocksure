# Branded emails

Every email the backend sends is plain text plus an HTML part in the StockSure
look. The renderer lives in `backend/apps/accounts/emails.py`; callers pass copy,
not markup.

## The set

| Email | Sent when | Caller |
|---|---|---|
| Confirm your email | Sign-up, or the owner asks for a new code | `send_email_code(..., EmailCode.Purpose.VERIFY)` |
| Set a new password | The owner asks for a password reset code | `send_email_code(..., EmailCode.Purpose.PASSWORD_RESET)` |
| Your password was changed | A password reset is confirmed | `notify_account_change` |
| Your app PIN was reset | The owner resets the phone PIN | `notify_account_change` |
| A staff member was added | The owner adds staff | `notify_account_change` |
| A staff PIN was reset | The owner resets a staff PIN | `notify_account_change` |
| Email delivery works | The `smtp-check` Lambda job is run by hand | `config/lambda_jobs.py` |

`notify_account_change` only sends to a confirmed address, and a mail failure is
logged; it never undoes the change that triggered it.

## Look

Tokens match `mobile/src/theme/tokens.ts`:

- paper `#F5F0E6`, card `#FBF8F2`, sand rule `#D8CBB3`
- ink `#1E1E1C`, muted `#6B655B`
- electric blue `#2F6BFF`, blue ink `#2559D9`, blue wash `#E4ECFF`

The mark and the `StockSure` wordmark are drawn with type, not images, so they
show even when a client blocks images. Space Grotesk is loaded with `@import`
where the client allows it and falls back to the platform UI face everywhere
else. A code sits in a blue panel in monospace, because it is the one thing the
reader needs.

The HTML uses tables and inline styles; a small `<style>` block adds dark mode
and a narrow-screen layout where supported, with the light version as fallback.
There are no links, images, tracking pixels or remote assets in the body.

## Copy

Write the way the app talks: second person, short sentences, plain words.

- Say **tax on sales**, **tax number**, **backup**. Do not use *turnover tax*,
  *TPIN*, *variance*, *reconcile*, *opening float* or *sync*.
- A code email says where to type the code, how long it works, and never to
  share it.
- A notice says what changed, when (Lusaka time), and what to do if it was not
  you.
- Keep subjects under 70 characters. Write the preheader separately; it should
  add a reason to open, not repeat the heading.

## Add or change an email

Call `send_branded` from the view:

```python
send_branded(
    to=user.email,
    subject="Your StockSure confirmation code",
    preheader="Use this code to finish setting up your shop. It expires in 10 minutes.",
    eyebrow="One last step",
    heading="Confirm your email",
    paragraphs=[f"Hello {user.full_name or 'there'},", "Enter this code in the app."],
    code=code,
    details=[("Email", user.email), ("Expires", "in 10 minutes")],
    note="If you did not ask for this code, ignore this email. Never share it.",
)
```

All caller text is escaped. `details`, `code`, `note`, `eyebrow`, `preheader`
and `closing` are optional; `tone` is `info` (default), `warning`, `danger` or
`success`.

Then add a `Sample` to `apps/accounts/management/commands/preview_emails.py`
and a case to `backend/tests/test_emails.py`.

## Preview and test

```bash
cd backend
python manage.py preview_emails --open   # writes build/email-preview/, sends nothing
python manage.py test tests.test_emails tests.test_auth
ruff check .
```

The preview command renders the same functions the app uses, so it is the
fastest way to check copy, spacing and dark mode before an email reaches an
inbox.
