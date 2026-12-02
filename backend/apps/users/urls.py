from django.urls import path

from . import views

urlpatterns = [
    path("csrf", views.CsrfView.as_view(), name="auth-csrf"),
    path("register", views.RegisterView.as_view(), name="auth-register"),
    path("login", views.LoginView.as_view(), name="auth-login"),
    path("logout", views.LogoutView.as_view(), name="auth-logout"),
    path("me", views.MeView.as_view(), name="auth-me"),
    path("wallet/challenge", views.WalletChallengeView.as_view(), name="auth-wallet-challenge"),
    path("wallet/link", views.WalletLinkView.as_view(), name="auth-wallet-link"),
    path("wallet", views.WalletView.as_view(), name="auth-wallet"),
]
