# StockSure TaxMate handoff

This is a source snapshot of the current TaxMate implementation, preserving each file's original path beneath this folder. The application files remain in their normal locations too.

## Resume notes

- TaxMate's owner-only backend endpoint grounds replies in reviewed answers and aggregate synced sales scoped to the authenticated owner's shop.
- Optional conversational wording uses Groq's Chat Completions API. Backend settings use `GROQ_API_KEY` and `TAXMATE_GROQ_MODEL` (default `openai/gpt-oss-120b`). The SAM template exposes `GroqApiKey` and `TaxmateGroqModel`.
- If Groq is unavailable, TaxMate falls back to reviewed guidance and backend-computed facts. Unreviewed Nyanja answers are not generated.
- Keep real API keys in ignored backend `.env` or deployment secrets. No real credentials are included here.
- Mobile TaxMate requests go through the shared API client. `Screen` supports the title leading control used by the navigation menu.

## Validation checkpoint

The TaxMate backend test class and Expo lint should be rerun after provider changes. Mobile typecheck has previously reported errors in the separate Google sign-in implementation; see the current project source for those errors.
