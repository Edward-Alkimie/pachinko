"""Accounts API: csrf, register, login, logout, me, and the wallet link. Session-cookie auth."""
import time

from django.contrib.auth import authenticate, login, logout
from django.db import IntegrityError, transaction
from django.utils.decorators import method_decorator
from django.views.decorators.csrf import csrf_protect, ensure_csrf_cookie
from rest_framework import status
from rest_framework.permissions import AllowAny
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle
from rest_framework.views import APIView

from . import wallet
from .models import WalletLink
from .serializers import LoginSerializer, RegisterSerializer, UserSerializer

INVALID_LOGIN = {"detail": "Invalid username or password."}


@method_decorator(ensure_csrf_cookie, name="get")
class CsrfView(APIView):
    """GET sets the `csrftoken` cookie; send it back as the X-CSRFToken header on POST/PUT."""

    permission_classes = [AllowAny]

    def get(self, request: Request) -> Response:
        return Response({"detail": "CSRF cookie set."})


class AnonymousAuthView(APIView):
    """Base for register/login: open to anonymous users, CSRF-checked, rate-limited.

    DRF only checks CSRF for already-logged-in sessions, so csrf_protect is added
    explicitly to block login-CSRF from other sites.
    """

    permission_classes = [AllowAny]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "auth"

    @method_decorator(csrf_protect)
    def dispatch(self, request, *args, **kwargs):
        return super().dispatch(request, *args, **kwargs)


class RegisterView(AnonymousAuthView):
    def post(self, request: Request) -> Response:
        serializer = RegisterSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        user = serializer.save()
        login(request, user)
        return Response(UserSerializer(user).data, status=status.HTTP_201_CREATED)


class LoginView(AnonymousAuthView):
    def post(self, request: Request) -> Response:
        serializer = LoginSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        user = authenticate(request, **serializer.validated_data)
        if user is None:  # wrong password, unknown user, or inactive: same answer
            return Response(INVALID_LOGIN, status=status.HTTP_400_BAD_REQUEST)
        login(request, user)
        return Response(UserSerializer(user).data)


class LogoutView(APIView):
    permission_classes = [AllowAny]

    def post(self, request: Request) -> Response:
        logout(request)
        return Response(status=status.HTTP_204_NO_CONTENT)


class MeView(APIView):
    def get(self, request: Request) -> Response:
        return Response(UserSerializer(request.user).data)


# --- Wallet link (docs/plans/leaderboard.md) ------------------------------------------------------
CHALLENGE_KEY = "wallet_challenge"
BAD_ADDRESS = {"detail": "That is not a Sui address."}


class WalletChallengeView(APIView):
    """POST {address} → {message}: the one-time text the wallet must sign (kept in the session)."""

    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "auth"

    def post(self, request: Request) -> Response:
        address = wallet.normalize_address(request.data.get("address"))
        if address is None:
            return Response(BAD_ADDRESS, status=status.HTTP_400_BAD_REQUEST)
        nonce, issued_at = wallet.new_nonce(), time.time()
        message = wallet.link_message(request.user.username, address, nonce, issued_at)
        request.session[CHALLENGE_KEY] = {"address": address, "message": message, "issued_at": issued_at}
        return Response({"message": message})


class WalletLinkView(APIView):
    """POST {address, signature}: link the wallet if it signed the session's challenge."""

    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "auth"

    def post(self, request: Request) -> Response:
        address = wallet.normalize_address(request.data.get("address"))
        signature = request.data.get("signature")
        if address is None or not isinstance(signature, str) or not signature:
            return Response({"detail": "Send the wallet address and its signature."}, status=status.HTTP_400_BAD_REQUEST)
        # A challenge is used once, whatever happens next.
        challenge = request.session.pop(CHALLENGE_KEY, None)
        if not challenge or challenge.get("address") != address:
            return Response({"detail": "Ask for a link message for this wallet first."}, status=status.HTTP_400_BAD_REQUEST)
        if time.time() - challenge["issued_at"] > wallet.CHALLENGE_SECONDS:
            return Response({"detail": "The link message expired. Try again."}, status=status.HTTP_400_BAD_REQUEST)
        if WalletLink.objects.filter(address=address).exclude(user=request.user).exists():
            return Response({"detail": "This wallet is linked to another account."}, status=status.HTTP_409_CONFLICT)
        try:
            valid = wallet.verify_signature(challenge["message"], signature, address)
        except wallet.WalletServiceUnavailable:
            return Response(
                {"detail": "Can't check the signature right now (physics-service is unavailable)."},
                status=status.HTTP_503_SERVICE_UNAVAILABLE,
            )
        if not valid:
            return Response({"detail": "The signature does not match this wallet."}, status=status.HTTP_400_BAD_REQUEST)
        try:
            with transaction.atomic():
                WalletLink.objects.update_or_create(user=request.user, defaults={"address": address})
        except IntegrityError:  # another account linked the same wallet at the same moment
            return Response({"detail": "This wallet is linked to another account."}, status=status.HTTP_409_CONFLICT)
        return Response({"address": address})


class WalletView(APIView):
    """DELETE: unlink this account's wallet (nothing linked is fine too)."""

    def delete(self, request: Request) -> Response:
        WalletLink.objects.filter(user=request.user).delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


class WalletListView(APIView):
    """GET → [{username, address}]: every linked wallet, so the 番付 ranking can show names. Public."""

    permission_classes = [AllowAny]

    def get(self, request: Request) -> Response:
        links = WalletLink.objects.select_related("user").order_by("address")
        return Response([{"username": link.user.username, "address": link.address} for link in links])
