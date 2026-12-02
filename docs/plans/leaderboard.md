# Design: 番付 leaderboard (step 6 of `sakura-frontend.md`)

**Goal:** a real global ranking on the Play view after sign-in (Sakura's 番付 panel): the top players by
net SUI or by rounds played, with sumo rank titles and your own row pinned, named by their Django
accounts where the wallet is linked.

**Decisions (2026-12-01, Kevin):**
- Django stays: agreed with Kiana, so `origin/chore/remove-django` is not merged as is.
- A Django account is linked to a Sui wallet by **signing a one-time message**. **physics-service
  verifies the signature** with `@mysten/sui`'s `verifyPersonalMessageSignature` (with a testnet client,
  so zkLogin wallets such as Slush work too). Django never handles crypto.
- The **numbers come from the chain, computed in the browser** from the Activity feed (`useActivity`),
  which already reads every round with its player, bet and net. Django only supplies the names
  (wallet links). No indexer.

**Out of scope:** contracts, physics, payouts; ranking by anything other than net SUI or rounds;
more than one wallet per account.

## 1. Data model (`backend/apps/users`)

```python
class WalletLink(models.Model):
    user = models.OneToOneField(User, on_delete=models.CASCADE, related_name="wallet")
    address = models.CharField(max_length=66, unique=True)  # "0x" + 64 lowercase hex
    linked_at = models.DateTimeField(auto_now_add=True)
```

- One wallet per account, one account per wallet (`unique`). Re-linking replaces the user's old link.
- Migration `users/0002_walletlink.py` (additive; nothing existing changes).
- The pending challenge lives in the **session** (`request.session["wallet_challenge"]` =
  `{address, nonce, issued_at}`), so it needs no table. It expires after 5 minutes and is used once.

## 2. The message the wallet signs

```
Project Pachinko: link this wallet to account "<username>".
Wallet: <address>
Nonce: <32 hex>
Issued: <ISO-8601 UTC>
```

UTF-8 bytes, signed with the wallet's *personal message* signing (not a transaction, so no gas and
nothing on-chain). The username and nonce stop a signature being replayed for another account or later.

## 3. API (SPEC.md §5 additions)

| Method + path | Body | Success | Errors |
|---|---|---|---|
| `POST /api/auth/wallet/challenge` | `{address}` | 200 `{message}` | 400 bad address · 403 signed out · 429 |
| `POST /api/auth/wallet/link` | `{address, signature}` | 200 `{address}` | 400 `{detail}` no / expired / other-address challenge, or bad signature · 403 signed out · 409 wallet linked to another account · 503 physics-service unreachable · 429 |
| `DELETE /api/auth/wallet` | — | 204 | 403 signed out |
| `GET /api/auth/me` | — | 200 `{id, username, wallet}` (`wallet`: address or `null`) | 403 signed out |
| `GET /api/wallets` | — | 200 `[{username, address}]` | — |

- Addresses are normalized (`0x` + 64 lowercase hex) before checking or storing.
- POSTs and DELETE need `X-CSRFToken` as today. challenge + link share the auth throttle.
- `GET /api/wallets` is public: it lists only accounts that chose to link. Wallet addresses are public
  on-chain anyway; the page says that linking shows your username on the ranking.

**physics-service** (SPEC.md §6 addition): `POST /wallet/verify` `{message, signature, address}` →
200 `{valid: true}` or `{valid: false, reason}`; 400 on a malformed request. It runs
`verifyPersonalMessageSignature(utf8(message), signature, { client: testnet, address })`.
Django calls it from `apps/users/wallet.py` (`requests`, 10 s timeout, `PHYSICS_SERVICE_URL`).
physics-service's HTTP server must be running for linking (`npm run dev:physics-service`).

## 4. Frontend

- `services/auth.ts`: `walletChallenge(address)`, `linkWallet(address, signature)`, `unlinkWallet()`,
  `fetchWalletLinks()`; `User` gains `wallet: string | null`.
- `useWalletLink`: challenge → `dAppKit.signPersonalMessage({ message })` → link → refresh `me`.
- The signed-in ema plaque shows `wallet 0x12…abcd · unlink`, or **Link connected wallet** when a wallet
  is connected but not linked (with a line that the username will show on the ranking).
- `rankPlayers(rounds, links, by, limit, me)` (pure, `game/ranking.ts`): per wallet: rounds = its bets;
  wagered = sum of bets; net = sum of `playerNet.netMist` over settled rounds. Sorted by net or rounds
  (ties: more rounds, then address). Name = linked username, else the short address. Top `limit`,
  plus `you` (the connected wallet's row) when it is outside the top. Titles: 1 横綱, 2–3 大関, 4–5 関脇,
  6–7 小結, rest 前頭 (as sakura-pachinko).
- `Banzuke` panel (Play view, left, under the ema, Sakura's `.banzuke` style): net SUI / rounds tabs,
  top 10, your row pinned and marked, "n players". Signed out: a line inviting sign-in. It reads the
  same `useActivity` feed as the 履歴 card and Activity view.

## 5. Tests (written first)

- Django `apps/users/tests/test_wallet_api.py`: challenge (signed out 403, bad address 400, message
  has username + nonce); link happy path with the physics client mocked; bad signature 400; expired or
  other-address challenge 400; challenge used once; wallet taken 409; physics-service down 503; unlink
  204; `me` shows the wallet; `GET /api/wallets` lists links.
- physics-service `tests/walletVerify.test.ts`: a real `Ed25519Keypair` signs the message → valid;
  wrong address → invalid; tampered message → invalid; malformed body → 400.
- Frontend: `ranking.test.ts` (totals, order, ties, names, your row pinned, titles); `Banzuke.test.tsx`
  (tabs, top 10, your row, signed out); auth service + `useWalletLink` with mocked fetch / dAppKit.

## 6. Build order (step 7)

- **7a backend:** physics-service `/wallet/verify` → Django `WalletLink` + migration + endpoints +
  `me.wallet` + `GET /api/wallets` → SPEC.md §5/§6.
- **7b frontend:** auth service + `useWalletLink` + plaque link UI → `rankPlayers` → `Banzuke` panel.
- Then ARCHITECTURE.md and a real check: link a wallet on testnet and see your name on the 番付.
