from django.contrib import admin
from django.urls import include, path

from apps.users.views import WalletListView

urlpatterns = [
    path("admin/", admin.site.urls),
    path("api/auth/", include("apps.users.urls")),  # Kevin: accounts
    path("api/wallets", WalletListView.as_view(), name="wallets"),  # Kevin: linked wallets (番付 names)
    path("api/rounds/", include("apps.rounds.urls")),  # Kevin: rounds + seeds
    path("api/results/", include("apps.results.urls")),  # shared: outcomes + /verify check
    # Reserved for Kiana: path("api/verification/", include("apps.verification.urls")),
]
