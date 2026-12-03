"""POST /api/v1/auth/google: "Save your shop" with Google."""

import json
from unittest.mock import patch

import httpx
from django.core.cache import cache
from django.test import TestCase, override_settings

from apps.accounts.google import GoogleTokenError, verify_google_id_token
from apps.accounts.models import User
from apps.shops.models import Membership

PIN_HASH = "sha256$" + ("a" * 32) + "$" + ("b" * 64)
WEB_CLIENT = "web-client.apps.googleusercontent.com"


def tokeninfo(status=200, **claims):
    body = {
        "aud": WEB_CLIENT,
        "iss": "https://accounts.google.com",
        "email": "Owner@Gmail.com",
        "email_verified": "true",
        "sub": "1234567890",
        "name": "Google Name",
    }
    body.update(claims)
    return httpx.Response(status, json=body, request=httpx.Request("GET", "https://oauth2.googleapis.com/tokeninfo"))


@override_settings(GOOGLE_CLIENT_IDS=[WEB_CLIENT])
class VerifyGoogleIdTokenTests(TestCase):
    def test_accepts_a_token_for_our_client(self):
        with patch("apps.accounts.google.httpx.get", return_value=tokeninfo()):
            identity = verify_google_id_token("token")
        self.assertEqual(identity.email, "owner@gmail.com")

    def test_refuses_another_apps_token(self):
        with (
            patch("apps.accounts.google.httpx.get", return_value=tokeninfo(aud="someone-else")),
            self.assertRaises(GoogleTokenError),
        ):
            verify_google_id_token("token")

    def test_refuses_an_unverified_address(self):
        with (
            patch("apps.accounts.google.httpx.get", return_value=tokeninfo(email_verified="false")),
            self.assertRaises(GoogleTokenError),
        ):
            verify_google_id_token("token")

    def test_refuses_a_token_google_rejects(self):
        with (
            patch("apps.accounts.google.httpx.get", return_value=tokeninfo(status=400)),
            self.assertRaises(GoogleTokenError),
        ):
            verify_google_id_token("token")


@override_settings(GOOGLE_CLIENT_IDS=[WEB_CLIENT])
class GoogleSignInTests(TestCase):
    endpoint = "/api/v1/auth/google"

    def setUp(self):
        cache.clear()

    def post(self, response=None, **overrides):
        body = {"idToken": "token", "id": "owner_phone", "name": "Elton", "phone": "0971234567", "pinHash": PIN_HASH}
        body.update(overrides)
        with patch("apps.accounts.google.httpx.get", return_value=response or tokeninfo()):
            return self.client.post(self.endpoint, data=json.dumps(body), content_type="application/json")

    def test_creates_a_verified_owner_with_no_password(self):
        response = self.post()
        self.assertEqual(response.status_code, 201, response.content)
        user = User.objects.get()
        self.assertEqual(user.email, "owner@gmail.com")
        self.assertIsNotNone(user.email_verified_at)
        self.assertFalse(user.has_usable_password())
        self.assertEqual(user.full_name, "Elton")
        self.assertEqual(user.client_id, "owner_phone")
        self.assertTrue(Membership.objects.filter(user=user, role=Membership.Role.OWNER).exists())
        data = response.json()
        self.assertTrue(data["deviceToken"])
        self.assertEqual(data["owner"]["email"], "owner@gmail.com")

    def test_a_retry_returns_the_same_account(self):
        first = self.post()
        second = self.post()
        self.assertEqual(second.status_code, 200, second.content)
        self.assertEqual(first.json()["owner"]["id"], second.json()["owner"]["id"])
        self.assertEqual(User.objects.count(), 1)

    def test_a_google_account_with_a_shop_is_refused(self):
        self.post()
        response = self.post(id="owner_other_phone", phone="0961234567")
        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.json()["code"], "google_taken")

    def test_a_phone_number_with_an_account_is_refused(self):
        self.post()
        response = self.post(tokeninfo(email="someone.else@gmail.com"), id="owner_other_phone")
        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.json()["code"], "phone_taken")

    def test_a_bad_token_is_refused(self):
        response = self.post(tokeninfo(aud="someone-else"))
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.json()["code"], "google_invalid")
        self.assertEqual(User.objects.count(), 0)

    def test_google_down_is_a_503(self):
        with patch("apps.accounts.google.httpx.get", side_effect=httpx.ConnectError("down")):
            response = self.client.post(
                self.endpoint,
                data=json.dumps({"idToken": "t", "id": "o", "name": "E", "phone": "0971234567"}),
                content_type="application/json",
            )
        self.assertEqual(response.status_code, 503)
        self.assertEqual(response.json()["code"], "google_unavailable")

    @override_settings(GOOGLE_CLIENT_IDS=[])
    def test_off_when_not_configured(self):
        response = self.post()
        self.assertEqual(response.status_code, 503)


@override_settings(GOOGLE_CLIENT_IDS=[WEB_CLIENT])
class GoogleLoginTests(TestCase):
    """POST /api/v1/auth/google/login: an owner who already has an account."""

    endpoint = "/api/v1/auth/google/login"

    def setUp(self):
        cache.clear()

    def login(self, response=None):
        with patch("apps.accounts.google.httpx.get", return_value=response or tokeninfo()):
            return self.client.post(self.endpoint, data=json.dumps({"idToken": "token"}), content_type="application/json")

    def save_shop_with_google(self):
        body = {"idToken": "token", "id": "owner_phone", "name": "Elton", "phone": "0971234567", "pinHash": PIN_HASH}
        with patch("apps.accounts.google.httpx.get", return_value=tokeninfo()):
            self.client.post("/api/v1/auth/google", data=json.dumps(body), content_type="application/json")
        return User.objects.get(email="owner@gmail.com")

    def test_signs_in_an_owner_saved_with_google(self):
        user = self.save_shop_with_google()
        response = self.login()
        self.assertEqual(response.status_code, 200, response.content)
        data = response.json()
        self.assertEqual(data["owner"]["email"], user.email)
        self.assertTrue(data["deviceToken"])

    def test_signs_in_an_owner_who_confirmed_the_email_by_code(self):
        user = self.save_shop_with_google()
        user.email = "Owner@Gmail.com"
        user.save(update_fields=["email"])
        self.assertEqual(self.login().status_code, 200)

    def test_an_unknown_google_account_has_no_shop(self):
        response = self.login()
        self.assertEqual(response.status_code, 404)
        self.assertEqual(response.json()["code"], "google_no_account")
        self.assertEqual(User.objects.count(), 0)

    def test_an_unconfirmed_email_is_not_signed_in(self):
        user = self.save_shop_with_google()
        user.email_verified_at = None
        user.save(update_fields=["email_verified_at"])
        self.assertEqual(self.login().status_code, 404)

    def test_a_staff_member_is_not_signed_in_as_an_owner(self):
        user = self.save_shop_with_google()
        Membership.objects.filter(user=user).update(role=Membership.Role.ASSISTANT)
        self.assertEqual(self.login().status_code, 404)

    def test_a_bad_token_is_refused(self):
        self.save_shop_with_google()
        response = self.login(tokeninfo(aud="someone-else"))
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.json()["code"], "google_invalid")

    @override_settings(GOOGLE_CLIENT_IDS=[])
    def test_off_when_not_configured(self):
        self.assertEqual(self.login().status_code, 503)
