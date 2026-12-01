"""Linking a Sui wallet to an account (docs/plans/leaderboard.md, SPEC.md §5).

Django never checks signatures itself: physics-service (Node, @mysten/sui) does, so every Sui
signature scheme works, zkLogin included. This module builds the one-time message and asks it.
"""
import re
import secrets
from datetime import datetime, timezone

import requests
from django.conf import settings

ADDRESS_RE = re.compile(r"^0x[0-9a-f]{1,64}$")
#: A challenge is good for 5 minutes, once.
CHALLENGE_SECONDS = 5 * 60
TIMEOUT_SECONDS = 10


class WalletServiceUnavailable(Exception):
    """physics-service could not be reached or failed: the link can't be checked right now."""


def normalize_address(value: object) -> str | None:
    """`0xAB` → `0x000…0ab` (0x + 64 lowercase hex), or None if it isn't a Sui address."""
    if not isinstance(value, str):
        return None
    text = value.strip().lower()
    if not ADDRESS_RE.match(text):
        return None
    return "0x" + text[2:].rjust(64, "0")


def new_nonce() -> str:
    return secrets.token_hex(16)


def link_message(username: str, address: str, nonce: str, issued_at: float) -> str:
    """The exact text the wallet signs. The username and nonce stop a signature being reused."""
    issued = datetime.fromtimestamp(issued_at, tz=timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    return (
        f'Project Pachinko: link this wallet to account "{username}".\n'
        f"Wallet: {address}\n"
        f"Nonce: {nonce}\n"
        f"Issued: {issued}"
    )


def verify_signature(message: str, signature: str, address: str) -> bool:
    """Ask physics-service POST /wallet/verify whether `signature` signs `message` from `address`."""
    url = settings.PHYSICS_SERVICE_URL.rstrip("/") + "/wallet/verify"
    try:
        response = requests.post(
            url,
            json={"message": message, "signature": signature, "address": address},
            timeout=TIMEOUT_SECONDS,
        )
    except requests.RequestException as exc:
        raise WalletServiceUnavailable(str(exc)) from exc
    if response.status_code != 200:
        raise WalletServiceUnavailable(f"physics-service answered {response.status_code}")
    return response.json().get("valid") is True
