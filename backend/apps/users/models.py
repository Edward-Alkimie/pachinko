"""Custom user model.

Declared before the first migration so fields can be added later without swapping the
user model mid-project (e.g. a Sui wallet address, once the Sui integration starts).
"""
from django.conf import settings
from django.contrib.auth.models import AbstractUser
from django.db import models


class User(AbstractUser):
    """Username + hashed password account (Django's built-in auth fields)."""


class WalletLink(models.Model):
    """The Sui wallet an account proved it owns (signed message, docs/plans/leaderboard.md).

    One wallet per account and one account per wallet; it names the wallet on the 番付 ranking.
    """

    user = models.OneToOneField(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="wallet")
    address = models.CharField(max_length=66, unique=True)  # "0x" + 64 lowercase hex
    linked_at = models.DateTimeField(auto_now_add=True)

    def __str__(self) -> str:
        return f"{self.user} → {self.address}"
