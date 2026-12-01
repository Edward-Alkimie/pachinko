"""Wallet link API (docs/plans/leaderboard.md, SPEC.md §5): link one Sui wallet to an account by a
signed one-time message. physics-service checks the signature; here it is mocked."""
import re
from unittest import mock

import requests
from django.contrib.auth import get_user_model
from django.core.cache import cache
from rest_framework.test import APITestCase

from apps.users import wallet
from apps.users.models import WalletLink

ADDR = "0x" + "ab" * 32
ADDR2 = "0x" + "cd" * 32
VERIFY = "apps.users.views.wallet.verify_signature"


class WalletApiTests(APITestCase):
    def setUp(self):
        cache.clear()
        self.user = get_user_model().objects.create_user("kevin", password="correct-horse-battery-9")
        self.client.force_login(self.user)

    def challenge(self, address=ADDR):
        return self.client.post("/api/auth/wallet/challenge", {"address": address}, format="json")

    def link(self, address=ADDR, signature="c2ln"):
        return self.client.post("/api/auth/wallet/link", {"address": address, "signature": signature}, format="json")

    # --- challenge ---------------------------------------------------------------
    def test_challenge_needs_sign_in(self):
        self.client.logout()
        self.assertEqual(self.challenge().status_code, 403)

    def test_challenge_rejects_a_bad_address(self):
        for bad in ["", "abc", "0xzz", "0x" + "a" * 65, 12]:
            self.assertEqual(self.challenge(bad).status_code, 400, bad)

    def test_challenge_message_names_the_account_wallet_and_a_nonce(self):
        response = self.challenge()
        self.assertEqual(response.status_code, 200)
        message = response.data["message"]
        self.assertIn('account "kevin"', message)
        self.assertIn(f"Wallet: {ADDR}", message)
        self.assertRegex(message, r"Nonce: [0-9a-f]{32}")
        self.assertNotEqual(message, self.challenge().data["message"])  # a fresh nonce each time

    def test_challenge_normalizes_the_address(self):
        message = self.challenge("0xAB").data["message"]
        self.assertIn("Wallet: 0x" + "0" * 62 + "ab", message)

    # --- link ------------------------------------------------------------------------
    def test_link_with_a_valid_signature(self):
        message = self.challenge().data["message"]
        with mock.patch(VERIFY, return_value=True) as verify:
            response = self.link()
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data, {"address": ADDR})
        verify.assert_called_once_with(message, "c2ln", ADDR)
        self.assertEqual(self.client.get("/api/auth/me").data["wallet"], ADDR)

    def test_link_needs_a_challenge_for_that_address(self):
        with mock.patch(VERIFY, return_value=True):
            self.assertEqual(self.link().status_code, 400)
            self.challenge(ADDR)
            self.assertEqual(self.link(ADDR2).status_code, 400)

    def test_a_challenge_is_used_once(self):
        self.challenge()
        with mock.patch(VERIFY, return_value=False):
            self.assertEqual(self.link().status_code, 400)
        with mock.patch(VERIFY, return_value=True):
            self.assertEqual(self.link().status_code, 400)
        self.assertFalse(WalletLink.objects.exists())

    def test_a_challenge_expires(self):
        self.challenge()
        # Only the views' clock jumps past the 5-minute window (not the whole process's).
        with mock.patch("apps.users.views.time") as clock, mock.patch(VERIFY, return_value=True):
            clock.time.return_value = 10**12
            response = self.link()
        self.assertEqual(response.status_code, 400)
        self.assertRegex(response.data["detail"], re.compile("expired", re.I))

    def test_link_rejects_a_bad_signature(self):
        self.challenge()
        with mock.patch(VERIFY, return_value=False):
            response = self.link()
        self.assertEqual(response.status_code, 400)
        self.assertFalse(WalletLink.objects.exists())

    def test_a_wallet_belongs_to_one_account(self):
        other = get_user_model().objects.create_user("kiana", password="correct-horse-battery-9")
        WalletLink.objects.create(user=other, address=ADDR)
        self.challenge()
        with mock.patch(VERIFY, return_value=True):
            self.assertEqual(self.link().status_code, 409)

    def test_physics_service_down_is_503(self):
        self.challenge()
        with mock.patch(VERIFY, side_effect=wallet.WalletServiceUnavailable("down")):
            self.assertEqual(self.link().status_code, 503)

    def test_relinking_replaces_the_old_wallet(self):
        for address in (ADDR, ADDR2):
            self.challenge(address)
            with mock.patch(VERIFY, return_value=True):
                self.assertEqual(self.link(address).status_code, 200)
        self.assertEqual(list(WalletLink.objects.values_list("address", flat=True)), [ADDR2])

    def test_link_needs_sign_in(self):
        self.client.logout()
        self.assertEqual(self.link().status_code, 403)

    # --- unlink, me, public list ---------------------------------------------------
    def test_unlink(self):
        WalletLink.objects.create(user=self.user, address=ADDR)
        self.assertEqual(self.client.delete("/api/auth/wallet").status_code, 204)
        self.assertIsNone(self.client.get("/api/auth/me").data["wallet"])
        self.assertEqual(self.client.delete("/api/auth/wallet").status_code, 204)  # nothing linked: still fine

    def test_wallet_list_is_public(self):
        WalletLink.objects.create(user=self.user, address=ADDR)
        self.client.logout()
        response = self.client.get("/api/wallets")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data, [{"username": "kevin", "address": ADDR}])


class VerifySignatureClientTests(APITestCase):
    """apps/users/wallet.py: the call to physics-service POST /wallet/verify."""

    def reply(self, status, body):
        response = mock.Mock(status_code=status)
        response.json.return_value = body
        return response

    def test_valid_and_invalid(self):
        with mock.patch("apps.users.wallet.requests.post", return_value=self.reply(200, {"valid": True})) as post:
            self.assertTrue(wallet.verify_signature("m", "s", ADDR))
        self.assertTrue(post.call_args.args[0].endswith("/wallet/verify"))
        self.assertEqual(post.call_args.kwargs["json"], {"message": "m", "signature": "s", "address": ADDR})
        with mock.patch("apps.users.wallet.requests.post", return_value=self.reply(200, {"valid": False, "reason": "x"})):
            self.assertFalse(wallet.verify_signature("m", "s", ADDR))

    def test_unreachable_or_failing_service(self):
        with mock.patch("apps.users.wallet.requests.post", side_effect=requests.ConnectionError()):
            with self.assertRaises(wallet.WalletServiceUnavailable):
                wallet.verify_signature("m", "s", ADDR)
        with mock.patch("apps.users.wallet.requests.post", return_value=self.reply(500, {})):
            with self.assertRaises(wallet.WalletServiceUnavailable):
                wallet.verify_signature("m", "s", ADDR)
