# Pachinko Spec (v0 — draft)

Shared contract between frontend, physics-service, backend and verifier.

## 1. Machine config (`physics/src/config.ts`, version `pachinko-v0.3.0`, the Sakura shrine board)
- Units: 1 unit = 1 pixel of the board art (120 × 200), seconds. Origin top-left, **y points down**,
  gravity `(0, 700)`.
- Geometry: `physics/src/sakuraLevel.ts`, a copy of `sakura-pachinko/src/level.json` with a taller dome (v0.3.0: a squared arch, superellipse exponent 2.6, over x 8..112 reaching y = 10; the branch walls lengthened to meet it):
  13 wall / rail polylines, 50 pins (incl. the 2 bell bodies), 2 kickers (restitution 1.3, combine Max),
  3 kinematic spinners (hub radius 1.5 + arm boxes), 2 push zones, 2 bell rings (display only).
- Materials: ball radius 2, density 1, restitution 0.45, friction 0.1; walls and pins 0.45 / 0.1;
  spinners 0.5 / 0.2.
- 7 pockets by x: `[0,23) [23,38) [38,53) [53,68) [68,83) [83,98) [98,120]`; a ball has landed when
  `y > exitY = 148`.
- Launcher: x = 61 ± 20 (Sakura's spawn x ∈ [41, 81]), y = 26.5 (Sakura used 37.5), horizontal speed within ± 30.
- Timing: 120 Hz, a ball every 18 ticks, 100 balls, `maxTicks` = 28 800 (240 s).
- Nudge (anti-stuck): a ball slower than 3 units/s for 60 ticks in a row gets impulse
  `(±25, −20) · mass`, + when `(tick + ball_id)` is even.
- `validateConfig` must return `[]`. Any value change ⇒ bump `version`.
- v0.1.0 (the 48 × 64 pin grid) and v0.2.0 (Sakura's original round dome, top y = 28) are retired: rounds
  played on them can no longer be replayed by this code.

## 2. Seed derivation (`physics/src/seed.ts`)
- Seed: 32 bytes, written as 64 hex chars (optional `0x`). Real rounds: from `sui::random`.
- `bytes = HMAC-SHA256(key = seed, msg)` where `msg` (13 bytes) =
  `round_id` u64 big-endian ‖ `ball_id` u32 big-endian ‖ `event_id` u8.
- `event_id`: `0x01` = launch. (Other ids reserved.) The round's active pockets come from the same seed under
  their own tag (§8), not from this HMAC.
- `unit(k) = u32_be(bytes[4k..4k+4]) / 2^32` ∈ [0, 1).
- Launch of ball `i`: `tick = i · launchIntervalTicks`,
  `x = launcher.x + (2·unit(0) − 1)·spreadX`, `vx = (2·unit(1) − 1)·maxVx`, `y = launcher.y`, `vy = 0`.
- Test vector: seed `000102…1e1f`, round 1, ball 0 → `x = 58.232711762189865`, `vx = 23.516175113618374`
  (v0.2.0 launcher; the derivation and its `unit` values are the same as in v0.1.0).

## 3. Round simulation and output (`physics/src/runRound.ts`, `hash.ts`)
- Engine: `@dimforge/rapier2d-deterministic-compat` **0.21.0** exactly. `dt = 1 / tickHz`. Balls use CCD.
- World, built in this order: one fixed body with the walls (polylines), pins, kickers; then each
  spinner's kinematic body (hub ball + arm cuboids).
- Each tick, in this order: (1) spawn balls whose `tick` == now, ball-id order;
  (2) each spinner's next rotation = `ω · (tick + 1) · dt` (never accumulated);
  (3) ball-id order: push-zone impulse `force · dt · mass` when inside a zone, then the nudge;
  (4) `world.step()`; (5) ball-id order: ball with `y > exitY` has landed →
  pocket = the one with `xMin ≤ x < xMax` (outside → the nearest end pocket), ball removed.
- Ends when all balls landed, or at `maxTicks`; unlanded balls → outcome `-1`.
- `outcomes: number[]` — pocket id per ball, in ball-id order.
- `resultHash = SHA-256(
    "PACHINKO-RESULT-V1" ‖ u16 BE len(version) ‖ version ‖ seed (32) ‖ u64 BE round_id
    ‖ u32 BE ball_count ‖ i16 BE outcome × ball_count)`, lowercase hex.
- Golden fixture (v0.3.0): seed `000102…1e1f`, round 1 → `endTick 2137`,
  hash `c006a20ae2ed7d4384632e8cd2d140822bb1090561f30f38e2f131ec661a3da6`. Every platform must match.

## 4. Backend check
Backend re-runs `runRound(seed)` with the same physics version and compares each
ball's outcome. Backend outcome is authoritative on mismatch.

## 5. Accounts API (`backend/apps/users`, v0)
Base path `/api/auth/`. Session-cookie auth. JSON in and out.

| Method + path | Body | Success | Errors |
|---|---|---|---|
| `GET csrf` | — | 200, sets `csrftoken` cookie | — |
| `POST register` | `{username, password}` | 201 `{id, username}`, signed in | 400 `{username: [..]}` / `{password: [..]}`, 429 |
| `POST login` | `{username, password}` | 200 `{id, username}` | 400 `{detail}` (same for bad user or bad password), 429 |
| `POST logout` | — | 204 | — |
| `GET me` | — | 200 `{id, username}` | 403 when signed out |

- Every POST needs header `X-CSRFToken` = value of the `csrftoken` cookie (403 otherwise).
- Usernames: Django rules (≤ 150 chars, letters/digits/`@.+-_`), NFKC-normalized.
- Passwords: Django's 4 standard validators (length ≥ 8, not common, not all digits,
  not like the username). Never returned.
- Rate limit on register + login: `AUTH_THROTTLE_RATE` (default `10/min`) per client IP.
- Other apps (rounds, verification) use the same session: `request.user` is the account.
- Every user reply (`register`, `login`, `me`) is `{id, username, wallet}`; `wallet` is the linked Sui
  address or `null`.

**Wallet link** (`docs/plans/leaderboard.md`): an account links one Sui wallet by signing a one-time
message; a wallet belongs to one account.

| Method + path | Body | Success | Errors |
|---|---|---|---|
| `POST wallet/challenge` | `{address}` | 200 `{message}` | 400 not a Sui address, 403 signed out, 429 |
| `POST wallet/link` | `{address, signature}` | 200 `{address}` | 400 `{detail}` (no / expired / other-address challenge, bad signature), 403, 409 linked to another account, 503 physics-service unavailable, 429 |
| `DELETE wallet` | — | 204 (also when nothing was linked) | 403 |
| `GET /api/wallets` (public) | — | 200 `[{username, address}]` | — |

- Addresses are normalized to `0x` + 64 lowercase hex.
- The message, signed as a Sui *personal message* (no gas, nothing on-chain):
  ```
  Project Pachinko: link this wallet to account "<username>".
  Wallet: <address>
  Nonce: <32 hex>
  Issued: <YYYY-MM-DDTHH:MM:SSZ>
  ```
- The challenge is kept in the session for 5 minutes and is used once (a failed link uses it up).
- Django sends the signature to physics-service `POST /wallet/verify` (§6); re-linking replaces the old wallet.

## 6. Physics check API (`physics-service`, v0)
Node service on `PHYSICS_SERVICE_PORT` (default 8100). Called by Django `apps/results`;
Kiana's verifier can call it or reuse the same comparison.

`GET /health` → 200 `{ status: "ok", configVersion }` (the physics version this service runs).

`POST /wallet/verify` `{message, signature, address}` → 200 `{valid: true}` or `{valid: false, reason}`
(does `signature`, a base64 Sui signature, sign `message` as a personal message from `address`?); 400 on
a malformed body. Uses `@mysten/sui` `verifyPersonalMessageSignature` with a testnet client, so zkLogin
wallets verify too. Called by Django's wallet link (§5).

`POST /verify` — request:
```json
{ "seed": "<64 hex, optional 0x>", "roundId": "1",
  "configVersion": "pachinko-v0.1.0", "outcomes": [0, 6, 4, ...] }
```
- `roundId`: decimal string (preferred, u64) or a safe-integer number.
- `outcomes`: exactly `ballsPerRound` (100) integers, each `-1` … `pockets − 1`.

Response 200 (also when balls differ):
```json
{ "ok": false, "configVersion": "pachinko-v0.1.0", "seed": "…", "roundId": "1",
  "resultHash": "<SHA-256 of the SERVER outcomes>", "serverOutcomes": [ ... ],
  "mismatches": [ { "ballId": 0, "client": 3, "server": 0 } ] }
```
- `ok` = no mismatches. `serverOutcomes` / `resultHash` are authoritative (§4).

Errors: 400 `{error}` bad JSON or field · 409 `{error}` `configVersion` differs from the
service's · 413 body over 16 KiB · 404 other routes · 500 `{error: "internal error"}`.

Replay CLI: `npm run replay -- <seed> [roundId]` prints end tick, `resultHash`, pocket
tally and outcomes for one round (exit code 2 on bad arguments).


## 7. On-chain round (`contracts/pachinko`, v0)
Sui testnet, Move 2024. Design and open decisions: `docs/CONTRACTS.md`.

### 7.1 `round` module
`Round` (shared object, one per round):

| Field | Type | Meaning |
|---|---|---|
| `round_id` | `u64` | Sequential from 1 per published package (`Game.next_round_id`). Used as `round_id` in §2 and §3 |
| `player` | `address` | Placed the bet; receives the payout |
| `config_version` | `String` | Physics version the result must use (copied from `Game` at creation; starts `pachinko-v0.1.0`) |
| `seed` | `vector<u8>` | Empty until drawn, then 32 bytes from `sui::random` (the §2 seed) |
| `bet` | `Balance<SUI>` | Locked until finalized or refunded |
| `status` | `u8` | `0` BET_LOCKED · `1` SEEDED · `2` SUBMITTED · `3` CHALLENGED · `4` FINALIZED · `5` REFUNDED |
| `submit_window_ms` | `u64` | Copied from `Game` at creation (admin-set; starts at 120 000) |
| `submit_deadline_ms` | `u64` | `0` until seeded, then seed time + `submit_window_ms`; no result by then → refundable |

Entry functions:
```move
public fun create_round(game: &mut Game, bet: Coin<SUI>, ctx: &mut TxContext)       // → BET_LOCKED
entry fun draw_seed(round: &mut Round, r: &Random, clock: &Clock, ctx: &mut TxContext) // BET_LOCKED → SEEDED (separate tx)
public fun refund_unsubmitted(round: &mut Round, clock: &Clock, ctx: &mut TxContext)  // SEEDED → REFUNDED, now ≥ submit_deadline_ms
public fun set_config_version(_: &AdminCap, game: &mut Game, version: String)
public fun set_submit_window(_: &AdminCap, game: &mut Game, submit_window_ms: u64)
```
Events:
```move
RoundCreated { round: ID, round_id: u64, player: address, bet: u64, config_version: String }
SeedDrawn    { round: ID, round_id: u64, seed: vector<u8>, submit_deadline_ms: u64 }
Refunded     { round: ID, round_id: u64, player: address, amount: u64 }
```
Aborts: `EZeroBet` (0), `ESeedAlreadyDrawn` (1), `ENotSeeded` (2), `ENotSubmitted` (3), `ENotChallenged` (4),
`ESubmitWindowOpen` (5), `EZeroSubmitWindow` (6).

### 7.2 `verification` module
Outcomes on-chain are `vector<u16>`, one per ball; `0xFFFF` = `-1` (never landed). These are the
§3 `i16 BE` bytes, so `verification::result_hash` equals `hashRoundResult` (tested against the §3 golden fixture).

`House` (shared, created by admin): `treasury: Balance<SUI>`, `multipliers_bps: vector<u64>` (one per
pocket, 10 000 = 1×, max 100×; at least 3 pockets), `balls_per_round`, `operator_bond`, `challenger_bond`, `challenge_window_ms`,
`vote_window_ms`, `pool: committee::Pool` (`stake: u64`, `members: vector<address>`, stakes by address).

`Dispute` (dynamic field on a challenged `Round`, key `DisputeKey()`; removed when settled):
`deadline_ms: u64`, `excluded: vector<address>` (operator, challenger, player: never drawn), `committee: vector<address>`
(empty until drawn), `votes: vector<Vote { voter, result_hash }>`.

`Submission` (dynamic field on `Round`, key `SubmissionKey()`; kept after settlement as the final result):
`house: ID`, `operator: address`, `outcomes: vector<u16>`, `result_hash: vector<u8>`, `deadline_ms: u64`,
`operator_bond`, `challenger: Option<address>`, `challenger_bond`.

Entry functions:
```move
public fun submit_result(_: &OperatorCap, round: &mut Round, house: &House, outcomes: vector<u16>,
    result_hash: vector<u8>, bond: Coin<SUI>, clock: &Clock, ctx: &mut TxContext)       // SEEDED → SUBMITTED
public fun challenge(round: &mut Round, house: &House, bond: Coin<SUI>, clock: &Clock,
    ctx: &mut TxContext)                                                                 // SUBMITTED → CHALLENGED, now < deadline_ms
public fun finalize(round: &mut Round, house: &mut House, clock: &Clock, ctx: &mut TxContext)
                                                                                         // SUBMITTED → FINALIZED, now ≥ deadline_ms
entry fun select_committee(round: &mut Round, house: &mut House, r: &Random, clock: &Clock,
    ctx: &mut TxContext)                                                                 // CHALLENGED: draws 3 verifiers (separate tx)
public fun vote(round: &mut Round, house: &House, outcomes: vector<u16>, clock: &Clock,
    ctx: &mut TxContext)                                                                 // drawn verifier; 2 matching votes decide
public fun settle_dispute(round: &mut Round, house: &mut House, outcomes: vector<u16>, clock: &Clock,
    ctx: &mut TxContext)                                                                 // decided → FINALIZED; operator only until the vote deadline
public fun resolve_by_admin(_: &AdminCap, round: &mut Round, house: &mut House,
    correct_outcomes: vector<u16>, clock: &Clock, ctx: &mut TxContext)                  // undecided after the vote deadline → FINALIZED
public fun join_pool(house: &mut House, stake: Coin<SUI>, ctx: &mut TxContext)       // exact verifier stake
public fun leave_pool(house: &mut House, ctx: &mut TxContext): Coin<SUI>             // not while drawn for an open dispute
public fun result_hash(config_version: &String, seed: &vector<u8>, round_id: u64, outcomes: &vector<u16>): vector<u8>
```
Admin: `issue_operator_cap(&AdminCap, recipient, ctx)`, `create_house(&AdminCap, multipliers_bps,
balls_per_round, operator_bond, challenger_bond, challenge_window_ms, verifier_stake, vote_window_ms, ctx)`,
`withdraw_house(&AdminCap, house, amount, ctx): Coin<SUI>`. Anyone: `fund_house(house, Coin<SUI>)`.

Verdict: `operator_honest = (submitted result_hash == result_hash(correct_outcomes))`, where the correct outcomes
are the 2 matching committee votes, or the admin's after the vote deadline. Bonds: by the committee, the winner
gets its own bond + half the loser's and the majority voters split the other half (plus stake slashed from
minority voters); by the admin fallback, the winner gets both and drawn verifiers that voted wrong or not at
all are slashed, to the treasury. A slash is 1/10 of `verifier_stake`; the verifier stays in the pool until its
stake runs out. Details: `docs/CONTRACTS.md` §11.

Payout: `payout = bet × Σ multipliers_bps[outcome] / (ball_count × 10 000)`, summed only over balls whose outcome is
one of the round's 3 active pockets (§8); every other ball, and `0xFFFF`, pays 0. The bet joins the treasury first;
if the treasury still can't cover `payout`, the player gets the whole treasury instead (`PayoutCapped`), so
settlement never aborts. The page caps bets at `treasury × 10 000 / (max multiplier − 10 000)` (2.17× → treasury ÷ 1.17), the
largest bet whose worst case the treasury can pay.

Events:
```move
ResultSubmitted { round: ID, round_id: u64, operator: address, outcomes: vector<u16>, result_hash: vector<u8>, bond: u64, deadline_ms: u64 }
Challenged      { round: ID, round_id: u64, challenger: address, bond: u64 }
CommitteeSelected { round: ID, round_id: u64, committee: vector<address>, deadline_ms: u64 }
Voted           { round: ID, round_id: u64, voter: address, result_hash: vector<u8> }
Resolved        { round: ID, round_id: u64, operator_honest: bool, winner: address, award: u64, by_committee: bool, result_hash: vector<u8> }
Finalized       { round: ID, round_id: u64, player: address, payout: u64, result_hash: vector<u8> }
PayoutCapped    { round: ID, round_id: u64, player: address, owed: u64, paid: u64 }   // house couldn't cover: paid = whole treasury; before Finalized
```
Aborts: `EInvalidHouseConfig` (0), `EWrongBallCount` (1), `EInvalidOutcome` (2), `EHashMismatch` (3),
`EWrongBond` (4), `EWrongHouse` (5), `EWindowClosed` (6), `EWindowOpen` (7), (8 retired: was `EHouseInsolvent`),
`ENoDispute` (9), `ENotDecided` (10), `EOperatorsTurn` (11). Wrong status aborts with the `round` errors (§7.1).

`committee` events (the verifier pool):
```move
VerifierJoined  { verifier: address, stake: u64 }
VerifierLeft    { verifier: address, stake: u64 }
VerifierSlashed { verifier: address, amount: u64 }
```
`committee` aborts: `EWrongStake` (0), `EAlreadyMember` (1), `ENotMember` (2), `EOpenDuties` (3),
`ENotEnoughVerifiers` (4), `ECommitteeAlreadyDrawn` (5), `ENotInCommittee` (6), `EAlreadyVoted` (7),
`EVotingClosed` (8), `EVotingOpen` (9), `EAlreadyDecided` (10).

### 7.3 Shared chain code (`chain/`, `@pachinko/chain`) and the deployment file
Everything that talks to the contracts imports this package (scripts, operator, frontend, verifier).

- **Named deployments:** each teammate has their own copy of the contracts, in `chain/src/deployments/<name>.json`:
  `{ network: "testnet", packageId, gameId, houseId, adminCapId, operatorCapId, house: { multipliersBps[],
  ballsPerRound, operatorBondMist, challengerBondMist, challengeWindowMs, verifierStakeMist, voteWindowMs } }`.
  u64 values are decimal strings.
  - **Selecting:** `PACHINKO_DEPLOYMENT=<name>` in `.env` picks the file (lowercase letters, digits, dashes).
  - **Writing:** `npm run deploy:testnet` writes it, a redeploy replaces it, and the files are committed since the ids are public.
  - **Frontend:** `VITE_PACHINKO_DEPLOYMENT=<name>` (same file, read through a Vite glob).
  - **Reading:** `parseDeployment` (browser-safe) checks the shape. In Node, `@pachinko/chain/node` has `deploymentName`,
    `loadDeployment(name?)`, `saveDeployment` and `deploymentNames`.
- Transaction builders return an unsigned `Transaction`: `createRoundTx`, `drawSeedTx`, `refundUnsubmittedTx`,
  `submitResultTx`, `challengeTx`, `selectCommitteeTx`, `voteTx`, `settleDisputeTx`, `resolveByAdminTx`, `finalizeTx`, `joinPoolTx`,
  `leavePoolTx`, `setUpHouseTx`, `fundHouseTx`. Bonds and the verifier stake are split from gas using the deployment's amounts.
- Reads: `fetchRound` → `RoundView` (`seed` is `null` until drawn; `submitDeadlineMs`), `fetchSubmission` → `SubmissionView`
  (from SUBMITTED on), `fetchDispute` → `DisputeView` (committee, votes, deadline; only while CHALLENGED; `decidedHash(votes)` → the winning hash or `null`),
  `fetchPoolMembers` → addresses in the House's verifier pool, `RoundStatus`
  (§7.1 values). Events: BCS layouts + `eventType(packageId, name)` (module: `round`, `verification` or `committee`).
- Outcomes: `toOnchainOutcomes` / `fromOnchainOutcomes` (`-1` ↔ `0xFFFF`).
- Server side: `signAndExecute(client, signer, tx)` (throws on abort, waits for indexing), `readEvent`.
  `findFinalized(client, packageId, roundObjectId)` → the round's `Finalized` event (payout), or `null`.
  `findResolved(client, packageId, roundObjectId)` → the round's `Resolved` event (verdict, bond award), or `null`.
  `findRoundByNumber(client, packageId, roundId)` → the round's `RoundCreated` event (object id, player, bet), or `null`.
  `fetchRoundHistory(client, packageId, roundObjectId)` → `RoundHistory`: its `ResultSubmitted`, `Challenged`,
  `CommitteeSelected`, every `Voted`, `Resolved`, `Finalized` and `Refunded` event (`null` / empty = not yet).

## 8. Active pockets (`physics/src/pockets.ts`, `verification::active_pockets`)
Each round, only 3 of the pockets pay (`ACTIVE_POCKETS = 3`); balls in the other pockets pay nothing (§7.2).
The 3 come from the round seed (§2) under their own tag, so they are fixed when the seed is drawn, nobody
picks them, and they say nothing about the launches:
```
bytes  = SHA-256("PACHINKO-POCKETS-V1" ‖ seed (32) ‖ u64 BE round_id)
ids    = [0, 1, …, pocket_count − 1]
for i in 0, 1, 2:  j = i + u32_be(bytes[4i .. 4i+4]) mod (pocket_count − i);  swap ids[i], ids[j]
active = ids[0..3] sorted ascending
```
- Plain SHA-256 because Move has `sha2_256` but no HMAC-SHA256. The modulo bias is about 2⁻²⁹, which is negligible.
- Test vectors (seed `000102…1f`, 7 pockets): round 1 → `[1, 2, 5]`, round 2 → `[0, 4, 6]`, round 42 → `[0, 1, 6]`.
- It changes neither the simulation nor the result hash, so there is no config version bump.
- Each pocket is active with probability 3/7, so a ball lands in an active pocket with probability exactly 3/7
  whatever the board's odds. With one flat multiplier `M` on every pocket, the return to players is `3M/7`:
  2.17× → 93%.
