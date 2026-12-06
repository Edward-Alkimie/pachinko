# Project Pachinko

Physics-decided, replay-verifiable pachinko on Sui. See `docs/` for the spec and plan
(`docs/ARCHITECTURE.md` maps how the parts connect). Hosting everything on Railway:
`docs/DEPLOY_RAILWAY.md`.

## How it works

- **Sui draws the seed** for each round with on-chain randomness, so neither the player nor the operator picks it.
- **The board is the truth.** Your browser simulates the round from the seed with the shared physics. Any
  seed always gives the same 100 pockets, for everyone.
- **The operator reports the result** on-chain (outcomes + hash, with a bond). The contract can't run physics
  itself, so it accepts the report for a short challenge window.
- **Anyone can check it** against the board. If the operator lied (e.g. "every ball missed"), a challenge sends
  it to a committee of staked verifiers, who re-run the seed and vote. The liar loses their bond.
- Don't trust the website? `npm run replay -- <seed> <round>` prints the same board hash.

## Layout

| Folder | What | Stack |
|---|---|---|
| `physics/` | Shared deterministic physics (`runRound`) used by frontend and backend | TypeScript, Rapier 2D (deterministic) |
| `frontend/` | Game UI: plays on-chain rounds, replays any seed, and draws the round | React, TypeScript, Vite |
| `physics-service/` | Backend copy of the physics (re-runs a seed, checks outcomes) + the testnet operator | Node, TypeScript |
| `backend/` | Rounds, seeds, result storage, API | Django, DRF |
| `database/` | PostgreSQL setup notes and init scripts | PostgreSQL |
| `contracts/` | Sui Move package: `round` (bet + seed), `verification` (submit, challenge, payout) | Move (Sui testnet) |
| `chain/` | Shared Sui code: transaction builders, event/object readers, testnet deployment ids | TypeScript, Sui TS SDK |
| `scripts/` | Testnet tooling: deploy your contracts, play a round from the terminal as the player | TypeScript, Sui TS SDK |
| `docs/` | Spec and project plan | Markdown |

## Setup (first time only)

All commands run from the repo root.

### 1. Node and `.env`

```bash
npm install
cp .env.example .env
```

### 2. Backend

Needs Python 3.12. Create a virtual environment in `backend/.venv` and install the packages:

```bash
python3 -m venv backend/.venv
backend/.venv/bin/pip install -r backend/requirements.txt -r backend/requirements-dev.txt
```

`requirements.txt` is what the app needs to run; `requirements-dev.txt` adds development tools
(`coverage`). A server only needs the first. With [uv](https://docs.astral.sh/uv/) instead:
`uv venv --python 3.12 backend/.venv && uv pip install --python backend/.venv -r backend/requirements.txt -r backend/requirements-dev.txt`.

In `.env`, set `DJANGO_SECRET_KEY` (required, Django won't start without it):

```bash
python3 -c "import secrets; print(secrets.token_urlsafe(50))"   # paste the output as DJANGO_SECRET_KEY
```

Then create the database tables:

```bash
cd backend
set -a && . ../.env && set +a      # load .env
.venv/bin/python manage.py migrate
cd ..
```

The database is SQLite (`backend/db.sqlite3`) while `POSTGRES_HOST` is unset in `.env`. To use PostgreSQL
instead, run `docker compose --env-file .env up -d`, set `POSTGRES_HOST=localhost`, and run `migrate` again.

Optional: `.venv/bin/python manage.py createsuperuser` (from `backend/`) for the admin site at `/admin/`.

### 3. Sui testnet

Each teammate has their own deployment (contracts + House), picked by name in `.env`.
Details and troubleshooting: `contracts/pachinko/README.md`.

1. **Install the Sui CLI.** The deploy compiles the contracts with `sui move build`, so the CLI must be on
   your `PATH`. With the official installer, [suiup](https://github.com/MystenLabs/suiup):
   ```bash
   curl -sSfL https://raw.githubusercontent.com/MystenLabs/suiup/main/install.sh | sh
   suiup install sui@testnet
   sui --version          # not found? open a new terminal or add ~/.local/bin to PATH
   ```
2. **Create a testnet address and fund it** (about 0.2 SUI is enough):
   ```bash
   sui client                  # first run: choose testnet and an ed25519 key
   sui client active-address   # wrong network? sui client switch --env testnet
   sui client faucet           # or paste the address at https://faucet.sui.io
   sui client balance
   ```
3. **Export the key:** `sui keytool export --key-identity <your address>` → copy the `suiprivkey1…` value.
   This only reads your local keystore; never share or commit the value.
4. **Add to `.env`** (the name is lowercase letters, digits and dashes):
   ```bash
   SUI_PRIVATE_KEY=suiprivkey1...
   PACHINKO_DEPLOYMENT=<name>        # e.g. kevin
   VITE_PACHINKO_DEPLOYMENT=<name>   # e.g. kevin
   ```
5. **Test the contracts (optional):** `(cd contracts/pachinko && sui move test --lint)`.
6. **Deploy:** `npm run deploy:testnet` (needs `npm install` from step 1). It publishes the package, sets the
   game to this repo's physics version, creates and funds your House, and writes `chain/src/deployments/<name>.json`. Commit that file (public ids only).
   The deploying key holds the deployment's `AdminCap` and `OperatorCap`.
7. **Committee (optional, to settle challenges by vote):** create 3 more keys (`sui client new-address ed25519`,
   then `sui keytool export --key-identity <address>`), add `VERIFIER_PRIVATE_KEYS=key1,key2,key3` to `.env`,
   and run `npm run verifiers:setup` (funds them from your main key and registers them in the pool).

After any contract change, run `npm run deploy:testnet` again: it replaces your deployment file, and the new
House starts with an empty verifier pool, so run `npm run verifiers:setup` again too.
Then play a round: see [Run → Play a round on testnet](#play-a-round-on-testnet).

## Run

### Play a round on testnet

1. Terminal 1: `npm run operator` (keep it running; it draws seeds, runs physics, submits, finalizes, and draws and settles the committee on challenges).
2. Terminal 2 (if you set up the committee): `npm run verifier` (votes on challenges).
   Without it, challenges are settled by the admin fallback after the vote window.
3. Terminal 3: `npm run dev` → open `http://<host>/absproxy/5180/`.
4. Under **On-chain play**, connect a wallet (e.g. Slush, on testnet, with some test SUI) → **Play on-chain**.
5. Once the balls land, the page checks the operator's result against the board (hashes in the panel, pocket
   counts in **Board result**). While the challenge window is open you can **Challenge** (try it with
   `OPERATOR_CHEAT=shortchange` in `.env`); the panel then shows the committee's votes. It ends with your net. If the operator sends no result within 2 minutes of the seed, the
   panel offers **refund my bet**.
6. **Verify** (top of the page): enter any round number to see what the chain records for it (seed, submitted
   and paid result, challenge, committee votes, payout) and watch it replay on the board. When the balls land, the
   page marks each hash ✓/✗ against that replay. If the board is busy with an on-chain round, click
   **Replay on the board**. To check without trusting the website, copy the `npm run replay` command.
   Share a round as `#verify/<round>`.
   Under it, **Advanced: replay any seed** plays any seed and round id, on-chain or not.
7. **Activity** (top of the page, `#activity`): every round on the deployment, read live from Sui and refreshed
   every 10 s: player, bet, status and payout. Click a round to see each of its transactions (bet, seed, result,
   challenge, each verifier's vote marked correct and earned or wrong and slashed, payout) with Suiscan links and the player's net for the round (bet, payout,
   and the challenge bond won or lost), or open it on **Verify**. **Mine** narrows it
   to the connected wallet's rounds and shows what they spent, received and netted.

No browser? `npm run bet:testnet` bets, follows the round in the terminal, and challenges if the result doesn't match its replay.

### Backend

```bash
cd backend
set -a && . ../.env && set +a      # load .env
.venv/bin/python manage.py migrate
.venv/bin/python manage.py runserver 127.0.0.1:8000
```

The API runs at `http://127.0.0.1:8000`. Stop it with `Ctrl+C`.

## Test notes: running the demo

Needs Setup §3 done (deployment + `VITE_PACHINKO_DEPLOYMENT`) and a testnet wallet in the browser.
Open the page with `npm run dev`.

**Regular round**
1. `npm run operator`
2. On the page: **Play on-chain** → sign. "✓ The operator's result matches the board", and the round pays out after the challenge window.

**Forged round, no committee** (admin settles it)
1. Set `OPERATOR_CHEAT=shortchange` in `.env`, then `npm run operator`.
2. **Play on-chain** → the balls land normally, but "✗ The operator's result does not match the board", and
   **Board result** shows the operator claiming 0 in every pocket and 100 "never landed" → **Challenge**.
3. After the vote window (60 s), the operator's admin fallback settles it: verdict "caught", and the challenger wins the bond.

**Forged round, with committee** (verifiers vote)
1. Once: set `VERIFIER_PRIVATE_KEYS` and run `npm run verifiers:setup`.
2. Set `OPERATOR_CHEAT=shortchange`, then run `npm run operator` and `npm run verifier` in two terminals.
3. **Play on-chain** → **Challenge** → 3 verifiers are drawn and vote. The panel shows their votes and the verdict.

**Cheating verifier** (the committee slashes it)
1. Once: exactly 3 keys in `VERIFIER_PRIVATE_KEYS`, registered with `npm run verifiers:setup` (a pool of 3 means
   the cheater is always drawn). Optionally `VERIFIER_CHEAT_INDEX=1|2|3` picks the cheating key (default: the last).
2. Run `npm run operator` and `npm run verifier:cheat` (instead of `npm run verifier`) in two terminals.
   - With `OPERATOR_CHEAT=shortchange`: the cheater copies the operator's forged result (collusion).
   - Without it: the cheater votes a made-up wrong result against the honest operator.
3. **Play on-chain** → **Challenge**. The cheater votes first (`LIE vote` in its log), then the 2 honest keys outvote it.
   The contract takes 0.01 SUI of the cheater's 0.1 SUI stake and splits it between the 2 honest verifiers
   (`VerifierSlashed` in the operator's settlement transaction on Suiscan). A cheating operator also loses its bond.
4. The cheater stays in the pool, so just play again. After 10 wrong votes its stake is gone and it is removed:
   run `npm run verifiers:setup` to re-register it.

Remove `OPERATOR_CHEAT` afterwards. To check any finished round, use **Verify** → round number.

## Commands

| Command | What it does |
|---|---|
| `npm test` | All workspace tests |
| `npm run dev` | Frontend (code-server: `http://<host>/absproxy/5180/`) |
| `npm run dev:physics-service` | Physics service on :8100 (`POST /verify`, `POST /wallet/verify`: needed to link a wallet to an account) |
| `npm run replay -- <seed> [roundId]` | Re-run one round, print outcomes + hash |
| `npm run deploy:testnet` | Publish your contracts + House → `chain/src/deployments/<PACHINKO_DEPLOYMENT>.json` |
| `npm run operator` | Operator: draws seeds, runs physics, submits, finalizes. Also the fallback arbiter for challenges the committee leaves undecided |
| `npm run operator` with `OPERATOR_CHEAT=shortchange` in `.env` | Demo: the operator forges every result (player paid nothing), so a challenge can catch it |
| `npm run bet:testnet` | Player side only: bet, follow the round, replay it and challenge on a mismatch (needs the operator) |
| `npm run verifiers:setup` | Fund and register the `VERIFIER_PRIVATE_KEYS` in your House's verifier pool (safe to re-run) |
| `npm run verifier` | Verifier node: votes on challenged rounds with every drawn key (draws or settles only if the operator doesn't) |
| `npm run verifier:cheat` | Demo: same, but one key (`VERIFIER_CHEAT_INDEX`, default the last) votes a wrong result first, so the honest votes get it slashed |

## Who owns what

Kevin: `physics/`, game frontend, `physics-service/`, `backend/apps/users` + `apps/rounds`,
Move `round` module. Kiana: verifier, Verify page, `backend/apps/verification`
(`/api/verification/`), Move `verification` module. Shared: `docs/SPEC.md`,
`backend/apps/results`. Details: `docs/ARCHITECTURE.md` §5.


