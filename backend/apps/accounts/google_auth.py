"""Google OAuth code exchange and OpenID token verification."""

import requests
from django.conf import settings

TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token"


class GoogleAuthNotConfigured(Exception):
    pass


class GoogleTokenInvalid(Exception):
    pass


class GoogleVerificationUnavailable(Exception):
    pass


def _exchange_code(code: str, code_verifier: str, redirect_uri: str, client_id: str) -> str:
    audiences = getattr(settings, "GOOGLE_OAUTH_CLIENT_IDS", [])
    web_client_id = getattr(settings, "GOOGLE_OAUTH_WEB_CLIENT_ID", "")
    secret = getattr(settings, "GOOGLE_OAUTH_WEB_CLIENT_SECRET", "")
    if not audiences or not web_client_id or not secret:
        raise GoogleAuthNotConfigured
    if client_id not in audiences or client_id != web_client_id:
        raise GoogleTokenInvalid

    data = {
        "code": code,
        "client_id": client_id,
        "redirect_uri": redirect_uri,
        "grant_type": "authorization_code",
        "code_verifier": code_verifier,
    }
    data["client_secret"] = secret

    try:
        response = requests.post(TOKEN_ENDPOINT, data=data, timeout=10)
    except requests.RequestException as exc:
        raise GoogleVerificationUnavailable from exc

    if response.status_code == 400:
        raise GoogleTokenInvalid
    if response.status_code != 200:
        raise GoogleVerificationUnavailable
    try:
        token = response.json().get("id_token")
    except (AttributeError, ValueError) as exc:
        raise GoogleTokenInvalid from exc
    if not token:
        raise GoogleTokenInvalid
    return token


def authenticate_google_id_token(token: str) -> dict:
    """Validate a signed ID token from Google's native sign-in SDK."""
    audiences = getattr(settings, "GOOGLE_OAUTH_CLIENT_IDS", [])
    if not audiences:
        raise GoogleAuthNotConfigured
    try:
        from google.auth.transport.requests import Request
        from google.oauth2 import id_token

        claims = id_token.verify_oauth2_token(token, Request(), audience=audiences)
    except ValueError as exc:
        raise GoogleTokenInvalid from exc
    except Exception as exc:
        # Includes inability to fetch Google's rotating signing certificates.
        raise GoogleVerificationUnavailable from exc

    if not claims.get("email") or claims.get("email_verified") is not True:
        raise GoogleTokenInvalid
    return claims


def authenticate_google_code(
    code: str, code_verifier: str, redirect_uri: str, client_id: str
) -> dict:
    """Redeem a PKCE-bound web authorization code and validate its ID token."""
    return authenticate_google_id_token(
        _exchange_code(code, code_verifier, redirect_uri, client_id)
    )
