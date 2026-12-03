"""Checks a Google ID token from the app's "Continue with Google".

Google's tokeninfo endpoint validates the signature and expiry; this module
then checks the token was issued for one of StockSure's own client IDs, by
Google, for a verified address. No Google SDK is needed.
"""

from dataclasses import dataclass

import httpx
from django.conf import settings

TOKENINFO_URL = "https://oauth2.googleapis.com/tokeninfo"
ISSUERS = {"accounts.google.com", "https://accounts.google.com"}


class GoogleTokenError(Exception):
    """The token is missing, expired, forged, or not meant for StockSure."""


class GoogleUnavailable(Exception):
    """Google could not be reached to check the token."""


@dataclass(frozen=True)
class GoogleIdentity:
    subject: str
    email: str
    name: str


def verify_google_id_token(id_token: str) -> GoogleIdentity:
    audiences = set(settings.GOOGLE_CLIENT_IDS)
    if not audiences:
        raise GoogleUnavailable("Google sign-in is not configured on this server.")
    if not id_token:
        raise GoogleTokenError("No Google token was sent.")
    try:
        response = httpx.get(TOKENINFO_URL, params={"id_token": id_token}, timeout=10)
    except httpx.HTTPError as exc:
        raise GoogleUnavailable("Google could not be reached.") from exc
    if response.status_code >= 500:
        raise GoogleUnavailable("Google could not check the sign-in.")
    if response.status_code != 200:
        raise GoogleTokenError("Google did not accept this sign-in.")
    claims = response.json()
    if claims.get("aud") not in audiences:
        raise GoogleTokenError("This Google sign-in was made for another app.")
    if claims.get("iss") not in ISSUERS:
        raise GoogleTokenError("This sign-in did not come from Google.")
    if str(claims.get("email_verified")).lower() != "true" or not claims.get("email"):
        raise GoogleTokenError("Google has not verified this email address.")
    return GoogleIdentity(
        subject=str(claims.get("sub", "")),
        email=str(claims["email"]).strip().lower(),
        name=str(claims.get("name") or ""),
    )
