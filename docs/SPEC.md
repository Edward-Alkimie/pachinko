# Pachinko Spec (v0 — draft)

Shared contract between frontend, physics-service, backend and verifier.

## 1. Machine config (`physics/src/config.ts`, version `pachinko-v0.1.0`)
- Units: centimetres, seconds. Origin top-left, **y points down**, gravity `(0, 500)`.
- Board 48 × 64; ball radius 0.55; pin radius 0.2; 14 staggered pin rows (15 / 14 pins), spacing 3.
- 7 pockets covering x = 0–48: `[0,6) [6,13) [13,20) [20,28) [28,35) [35,42) [42,48]`, depth 6.
- Launcher: x = 24 ± 6, y = 3, horizontal speed within ± 20 (both from the seed).
- Timing: 120 Hz, a ball every 12 ticks (10/s), 100 balls, `maxTicks` = 7200 (60 s).
- Pin positions come from `buildPins(config)` (pure arithmetic). `validateConfig` must return `[]`.
- Any value change ⇒ bump `version`.

## 2. Seed derivation (`physics/src/seed.ts`)
- Seed: 32 bytes, written as 64 hex chars (optional `0x`). Real rounds: from `sui::random`.
- `bytes = HMAC-SHA256(key = seed, msg)` where `msg` (13 bytes) =
  `round_id` u64 big-endian ‖ `ball_id` u32 big-endian ‖ `event_id` u8.
- `event_id`: `0x01` = launch. (Other ids reserved.)
- `unit(k) = u32_be(bytes[4k..4k+4]) / 2^32` ∈ [0, 1).
- Launch of ball `i`: `tick = i · launchIntervalTicks`,
  `x = launcher.x + (2·unit(0) − 1)·spreadX`, `vx = (2·unit(1) − 1)·maxVx`, `y = launcher.y`, `vy = 0`.
- Test vector: seed `000102…1e1f`, round 1, ball 0 → `x = 23.16981352865696`, `vx = 15.677450075745583`.

## 3. Round simulation and output (`physics/src/runRound.ts`, `hash.ts`)
- Engine: `@dimforge/rapier2d-deterministic-compat` **0.21.0** exactly. `dt = 1 / tickHz`. Balls use CCD.
- Static colliders: walls + dividers (cuboids), pins (balls), all with pin restitution/friction.
- Each tick, in this order: (1) spawn balls whose `tick` == now, ball-id order; (2) `world.step()`;
  (3) ball-id order: ball with `y > board.height − pocketDepth + ball.radius` has landed →
  pocket = the one with `xMin ≤ x < xMax` (x = width → last pocket), ball removed.
- Ends when all balls landed, or at `maxTicks`; unlanded balls → outcome `-1`.
- `outcomes: number[]` — pocket id per ball, in ball-id order.
- `resultHash = SHA-256(
    "PACHINKO-RESULT-V1" ‖ u16 BE len(version) ‖ version ‖ seed (32) ‖ u64 BE round_id
    ‖ u32 BE ball_count ‖ i16 BE outcome × ball_count)`, lowercase hex.
- Golden fixture (v0.1.0): seed `000102…1e1f`, round 1 → `endTick 1422`,
  hash `06e86fe4ce78394b27ef1d942c164292ce763d94aa54ca20f82ccdb24b818151`. Every platform must match.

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

## 6. Physics check API (`physics-service`, v0)
Node service on `PHYSICS_SERVICE_PORT` (default 8100). Called by Django `apps/results`;
Kiana's verifier can call it or reuse the same comparison.

`GET /health` → 200 `{ status: "ok", configVersion }` (the physics version this service runs).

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

Replay CLI: `npm run replay -- <seed> [roundId] [--physics <version | v1 | v2>]` prints end
tick, `resultHash`, pocket tally and outcomes for one round (v2 adds lost balls, win × bet,
storms, patterns, jackpots); exit code 2 on bad arguments or an unknown version. Without
`--physics` it replays the on-chain version (`pachinko-v0.1.0`).

**Replay by version.** A round is always checked with the engine of the physics version it
records (`replayRound`, `engineFor` in `@pachinko/physics`), never "the current one". A released
version is never edited: any change to physics, layout, config or the Rapier package is a new
version string with its own engine entry and golden round (`GOLDEN_ROUNDS`). `selfTest()` re-runs
the golden rounds, so any machine (the browser's "Check this browser's physics") can confirm it
computes the same results as every other.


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
| `submit_deadline_ms` | `u64` | `0` until seeded, then seed time + `submit_window_ms`; no result by then → refundable (with the operator bond) |
| `created_ms` | `u64` | Time of the bet |
| `take_window_ms` | `u64` | Copied from `Game` at creation (admin-set; starts at 120 000); not taken by `created_ms + take_window_ms` → reclaimable |

Entry functions:
```move
public fun create_round(game: &mut Game, bet: Coin<SUI>, clock: &Clock, ctx: &mut TxContext) // → BET_LOCKED
public fun reclaim_untaken(round: &mut Round, clock: &Clock, ctx: &mut TxContext)  // BET_LOCKED → REFUNDED, now ≥ created_ms + take_window_ms
public fun set_config_version(_: &AdminCap, game: &mut Game, version: String)
public fun set_submit_window(_: &AdminCap, game: &mut Game, submit_window_ms: u64)
public fun set_take_window(_: &AdminCap, game: &mut Game, take_window_ms: u64)
public fun take_deadline_ms(round: &Round): u64                                    // created_ms + take_window_ms
```
The seed is drawn when an operator **takes** the round (`verification::take_round`, §7.2), which locks the operator
bond first: no seed exists before the operator has something to lose (fix for H1, docs/CONTRACTS.md §11.4).
```move
```
Events:
```move
RoundCreated { round: ID, round_id: u64, player: address, bet: u64, config_version: String }
SeedDrawn    { round: ID, round_id: u64, seed: vector<u8>, submit_deadline_ms: u64 }
Refunded     { round: ID, round_id: u64, player: address, amount: u64 }
```
Aborts: `EZeroBet` (0), `ESeedAlreadyDrawn` (1), `ENotSeeded` (2), `ENotSubmitted` (3), `ENotChallenged` (4),
`ESubmitWindowOpen` (5), `EZeroSubmitWindow` (6), `ETakeWindowOpen` (7), `EZeroTakeWindow` (8).

### 7.2 `verification` and `scoring` modules (Lantern Falls, `pachinko-v0.2.0`)
Since plan step 4a the contract plays Lantern Falls only: `round::INITIAL_CONFIG_VERSION` is `pachinko-v0.2.0`.
Rounds of the v1 board (`pachinko-v0.1.0`, earlier deployments) stay checkable off-chain (§6, `replayRound`).

Results on-chain are `balls: vector<u8>`: the §8.4 per-ball records, 7 bytes each (pocket i8 with
`0xFF` = lost, bonus, flags, landed tick u32 BE). These are the exact bytes the RESULT-V2 hash covers, so
`verification::result_hash` equals `hashRoundResultV2` (tested against the §8.4 golden fixture), and
`scoring::parse_balls` checks every field (pocket < pockets, or lost ⇔ tick `0xFFFFFFFF`; flags ≤ 3).
`@pachinko/chain` encodes them with `toOnchainBalls` / `fromOnchainBalls`.

`House` (shared, created by admin): `treasury: Balance<SUI>`, `rules: scoring::PayRules`, `balls_per_round`
(≤ 10 000), `operator_bond`, `challenger_bond`, `challenge_window_ms`, `vote_window_ms`,
`pool: committee::Pool` (`stake: u64`, `members: vector<address>`, stakes by address).

`scoring::PayRules` (copy, drop, store; built by `scoring::new_rules` in the House's creation transaction):
`hoard_pocket: u8`, `hits_for_storm`, `storm_marbles`, `calm_hoard_bps`, `storm_pocket_bps: vector<u64>` (one per
pocket: its length is the number of pockets, 2–127), `bonus_point_bps`, `twin_dragons_bps`, `mirror_bps`,
`wings_bps`, `staircase_bps`, `full_moon_bps`, `jackpot_bps` (each ≤ 10 000 000 = 1000×). `scoring::total_bps`
scores a round exactly as §8.4 (`createScorer` / `scoreRound`; Move tests check the golden round and one case
per rule against values from the TypeScript scorer). `scoring` aborts: `EInvalidRules` (0), `EInvalidBalls` (1).

`Dispute` (dynamic field on a challenged `Round`, key `DisputeKey()`; removed when settled):
`deadline_ms: u64`, `excluded: vector<address>` (operator, challenger, player: never drawn), `committee: vector<address>`
(empty until drawn), `votes: vector<Vote { voter, result_hash }>`.

`Take` (dynamic field on a taken `Round`, key `TakeKey()`): `house: ID`, `operator: address`, `bond: Balance<SUI>`.
Moved into the `Submission` by `submit_result`, or split by `refund_unsubmitted`.

`Submission` (dynamic field on `Round`, key `SubmissionKey()`; kept after settlement as the final result):
`house: ID`, `operator: address`, `balls: vector<u8>`, `result_hash: vector<u8>`, `deadline_ms: u64`,
`operator_bond`, `challenger: Option<address>`, `challenger_bond`.

Entry functions:
```move
entry fun take_round(_: &OperatorCap, round: &mut Round, house: &House, bond: Coin<SUI>, r: &Random,
    clock: &Clock, ctx: &mut TxContext)                                                  // BET_LOCKED → SEEDED: bond locked, then seed drawn
public fun submit_result(_: &OperatorCap, round: &mut Round, house: &House, balls: vector<u8>,
    result_hash: vector<u8>, clock: &Clock, ctx: &mut TxContext)                         // SEEDED → SUBMITTED (the taker only; uses the take's bond)
public fun refund_unsubmitted(round: &mut Round, clock: &Clock, ctx: &mut TxContext)  // SEEDED → REFUNDED, now ≥ submit_deadline_ms:
                                                                                         // player gets bet + 90 % of the bond, the sender 10 %
public fun challenge(round: &mut Round, house: &House, bond: Coin<SUI>, clock: &Clock,
    ctx: &mut TxContext)                                                                 // SUBMITTED → CHALLENGED, now < deadline_ms
public fun finalize(round: &mut Round, house: &mut House, clock: &Clock, ctx: &mut TxContext)
                                                                                         // SUBMITTED → FINALIZED, now ≥ deadline_ms
entry fun select_committee(round: &mut Round, house: &mut House, r: &Random, clock: &Clock,
    ctx: &mut TxContext)                                                                 // CHALLENGED: draws 3 verifiers (separate tx)
public fun vote(round: &mut Round, house: &mut House, balls: vector<u8>, clock: &Clock,
    ctx: &mut TxContext)                                                                 // drawn verifier; 2nd matching vote → FINALIZED
public fun resolve_by_admin(_: &AdminCap, round: &mut Round, house: &mut House,
    correct_balls: vector<u8>, clock: &Clock, ctx: &mut TxContext)                      // fallback after the vote deadline → FINALIZED
public fun join_pool(house: &mut House, stake: Coin<SUI>, ctx: &mut TxContext)       // exact verifier stake
public fun leave_pool(house: &mut House, ctx: &mut TxContext): Coin<SUI>             // not while drawn for an open dispute
public fun result_hash(config_version: &String, seed: &vector<u8>, round_id: u64, balls: &vector<u8>): vector<u8>
```
Admin: `issue_operator_cap(&AdminCap, recipient, ctx)`, `create_house(&AdminCap, rules: PayRules,
balls_per_round, operator_bond, challenger_bond, challenge_window_ms, verifier_stake, vote_window_ms, ctx)`,
`withdraw_house(&AdminCap, house, amount, ctx): Coin<SUI>`. Anyone: `fund_house(house, Coin<SUI>)`.

Verdict: `operator_honest = (submitted result_hash == result_hash(correct_balls))`, where the correct records
are the 2 matching committee votes, or the admin's after the vote deadline. Bonds: by the committee, the winner
gets its own bond + half the loser's and the majority voters split the other half (plus stake slashed from
minority voters, who leave the pool); by the admin fallback, the winner gets both and drawn verifiers that
voted wrong or not at all are slashed (half their stake, to the treasury). Details: `docs/CONTRACTS.md` §11.

Payout: `payout = floor(bet × scoring::total_bps(rules, balls) / (ball_count × 10 000))` (= physics `payoutFor`).
The Godot pay values are used for now (≈ 492 % return to player); real-money values with a house edge are a
later House setting, not a contract change.

Events:
```move
RoundTaken      { round: ID, round_id: u64, house: ID, operator: address, bond: u64 }
BondForfeited   { round: ID, round_id: u64, operator: address, to_player: u64, tip: u64, caller: address }
ResultSubmitted { round: ID, round_id: u64, operator: address, balls: vector<u8>, result_hash: vector<u8>, bond: u64, deadline_ms: u64 }
Challenged      { round: ID, round_id: u64, challenger: address, bond: u64 }
CommitteeSelected { round: ID, round_id: u64, committee: vector<address>, deadline_ms: u64 }
Voted           { round: ID, round_id: u64, voter: address, result_hash: vector<u8> }
Resolved        { round: ID, round_id: u64, operator_honest: bool, winner: address, award: u64, by_committee: bool, result_hash: vector<u8> }
Finalized       { round: ID, round_id: u64, player: address, payout: u64, result_hash: vector<u8> }
```
Aborts: `EInvalidHouseConfig` (0), `EWrongBallCount` (1: not 7 bytes × `balls_per_round`), `EHashMismatch` (3),
`EWrongBond` (4), `EWrongHouse` (5), `EWindowClosed` (6), `EWindowOpen` (7), `EHouseInsolvent` (8),
`ENoDispute` (9), `EWrongOperator` (10: only the operator that took the round may submit). Wrong status aborts
with the `round` errors (§7.1); an invalid record with `scoring::EInvalidBalls`.

`committee` events (the verifier pool):
```move
VerifierJoined  { verifier: address, stake: u64 }
VerifierLeft    { verifier: address, stake: u64 }
VerifierSlashed { verifier: address, amount: u64 }
```
`committee` aborts: `EWrongStake` (0), `EAlreadyMember` (1), `ENotMember` (2), `EOpenDuties` (3),
`ENotEnoughVerifiers` (4), `ECommitteeAlreadyDrawn` (5), `ENotInCommittee` (6), `EAlreadyVoted` (7),
`EVotingClosed` (8), `EVotingOpen` (9).

### 7.3 Shared chain code (`chain/`, `@pachinko/chain`) and the deployment file
Everything that talks to the contracts imports this package (scripts, operator, frontend, verifier).

- **Named deployments:** each teammate has their own copy of the contracts, in `chain/src/deployments/<name>.json`:
  `{ network: "testnet", packageId, gameId, houseId, adminCapId, operatorCapId, house: { rules: { hoardPocket,
  hitsForStorm, stormMarbles, calmHoardBps, stormPocketBps[], bonusPointBps, twinDragonsBps, mirrorBps, wingsBps,
  staircaseBps, fullMoonBps, jackpotBps }, ballsPerRound, operatorBondMist, challengerBondMist, challengeWindowMs,
  verifierStakeMist, voteWindowMs } }`. u64 values are decimal strings. A file from before the Lantern Falls House
  (with `multipliersBps`) is rejected with "redeploy"; the page then plays off-chain only. `payRulesOf` turns
  `rules` into physics `PayRules`, `payRulesSettings` the other way (the deploy script uses `payRulesFor`).
  - **Selecting:** `PACHINKO_DEPLOYMENT=<name>` in `.env` picks the file (lowercase letters, digits, dashes).
  - **Writing:** `npm run deploy:testnet` writes it, a redeploy replaces it, and the files are committed since the ids are public.
  - **Frontend:** `VITE_PACHINKO_DEPLOYMENT=<name>` (same file, read through a Vite glob).
  - **Reading:** `parseDeployment` (browser-safe) checks the shape. In Node, `@pachinko/chain/node` has `deploymentName`,
    `loadDeployment(name?)`, `saveDeployment` and `deploymentNames`.
- Transaction builders return an unsigned `Transaction`: `createRoundTx`, `takeRoundTx`, `refundUnsubmittedTx`, `reclaimUntakenTx`,
  `submitResultTx`, `challengeTx`, `selectCommitteeTx`, `voteTx`, `resolveByAdminTx`, `finalizeTx`, `joinPoolTx`,
  `leavePoolTx`, `setUpHouseTx`, `fundHouseTx`. Bonds and the verifier stake are split from gas using the deployment's amounts.
- Reads: `fetchRound` → `RoundView` (`seed` is `null` until drawn; `submitDeadlineMs`), `fetchSubmission` → `SubmissionView`
  (from SUBMITTED on), `fetchDispute` → `DisputeView` (committee, votes, deadline; only while CHALLENGED),
  `fetchPoolMembers` → addresses in the House's verifier pool, `RoundStatus`
  (§7.1 values). Events: BCS layouts + `eventType(packageId, name)` (module: `round`, `verification` or `committee`).
- Outcomes: `toOnchainOutcomes` / `fromOnchainOutcomes` (`-1` ↔ `0xFFFF`).
- Server side: `signAndExecute(client, signer, tx)` (throws on abort, waits for indexing), `readEvent`.
  `findFinalized(client, packageId, roundObjectId)` → the round's `Finalized` event (payout), or `null`.
  `findResolved(client, packageId, roundObjectId)` → the round's `Resolved` event (verdict, bond award), or `null`.
  `findRoundByNumber(client, packageId, roundId)` → the round's `RoundCreated` event (object id, player, bet), or `null`.
  `fetchRoundHistory(client, packageId, roundObjectId)` → `RoundHistory`: its `ResultSubmitted`, `Challenged`,
  `CommitteeSelected`, every `Voted`, `Resolved`, `Finalized` and `Refunded` event (`null` / empty = not yet).

## 8. Machine v2: Lantern Falls (draft; phase 0 of the remake)
v1 (§1–3) stays as it is, so rounds already played can still be verified. v2 gets its own
config version (planned `pachinko-v0.2.0`) and golden fixture in phase 1. The behaviour below
is ported from the Godot prototype `godot/lantern-falls-v3/main.gd` (line numbers in brackets).
Where its README and its code disagree, the code wins.

### 8.1 Layout (`physics/src/layout.ts`, data in `layouts/lanternFalls.ts`)
- Generated by `npm run export:layout` from `main.tscn` + `main.gd` + `project.godot`; never edited by hand.
  `source.sha256` = SHA-256 over the three files (each prefixed `"<byte length>:"`). A test fails when the
  Godot project changed but the export did not.
- **Units: Godot units (≈ m), seconds. y points UP** (as in Godot and three.js), x right, origin at the
  centre of the pocket floor. Gravity `(0, −9.8)`. Tick rate 120 Hz (from `project.godot`).
- Shapes are each collision shape's cross-section through the marble plane z = 0: circles (pins, gear
  hub, dragon coil, spheres) and rotated boxes (walls, ramps, tower, dividers). Numbers are rounded to
  5 decimals, so nothing in the machine is built with `Math.sin` / `Math.cos`. Back board and glass miss the plane.
- Contents: 155 fixed parts (127 pins), 1 kinematic gear, 2 windmill rotors, 2 golem arms, sensors
  (rune, sky jump, portal entrance, dragon's breath, updraft, 7 pockets), launch point, portal exit,
  pocket names `1 3 5 HOARD 5 3 1` (HOARD = pocket 3) and every `@export` setting (main.tscn's saved
  values win over main.gd's defaults: `gear_speed 1.4`, `magnet_pull 7`, `breath_force 13`,
  `marble_bounce 0.25`, `pin_bounce 0.5`).
- Surfaces: restitution = the piece's bounce setting (`bounce_for` [1234]), friction 0.3 on the sky
  bridge, 0.1 elsewhere; marble: `marble_bounce`, friction 0.25. Godot adds its default damping
  (0.1) to every body: marbles 0.1 linear / 0.1 angular, windmill rotors 0.8 + 0.1.

### 8.2 Simulation rules (target for phase 1)
Built: `runRoundV2(seed, roundId, LANTERN_FALLS_CONFIG)` (`physics/src/v2/`), config version `pachinko-v0.2.0`.
Engine stays `@dimforge/rapier2d-deterministic-compat` 0.21.0 (the machine is 2D; three.js only draws
it in 3D). Time is the integer `tick` being simulated, counted from 1. Every schedule below is written
in ticks (120 per second), so no float `mod` is needed.

Tick order: (1) launch; (2) gear angle, windmill and arm torques, then per marble in ball-id order:
breath / updraft push, unstick, lost check; (3) `world.step()`; (4) per marble in ball-id order: rune,
sky jump, portal, pocket. Pushes and torques are impulses (force · dt). Sensors are overlap tests of the
marble's circle against the sensor shape (axis-aligned boxes only), not Rapier events; "entry" means
overlapping now and not on the previous tick. Moving parts: the gear is kinematic; windmills and arms
are dynamic, translation-locked, gravity 0, never sleep, with Godot's mass and inertia about the pin
(collider density 0).

| Part | Rule |
|---|---|
| Gear | kinematic; angle −= spin / 120 per tick, spin = `gear_speed` (×1.6 in a storm) [1630] |
| Windmills | dynamic, translation locked; while abs(ω) < `windmill_spin`: torque (dir·`windmill_spin` − ω)·0.06, dir = +1, −1 alternating [1648] |
| Golem arms | dynamic, translation locked; torque −35·d − 1.6·ω, and −sign(d)·60 more when abs(d) > 0.6, d = angle − rest (wrapped to ±π) [1637] |
| Dragon's breath | on when `tick mod 720 > 480` (calm) / `tick mod 360 > 192` (storm) [1618]; force (−`breath_force`, j)·mass, j ∈ [−1.5, 1.5] |
| Updraft | on when `(tick + 240) mod 900 > 600` [1621]; force (j, `updraft_force`)·mass, j ∈ [−1, 1] |
| Rune ring | charged when `tick mod 240 < 138` [1590]; on entry: impulse (3.6, 0.3)·mass, bonus +1 [1594] |
| Sky jump | first entry per marble: bonus +5 [1597] |
| Portal | on entry: move to `portalExit`, velocity (2.4, 0.5), marble becomes *blessed*, bonus +2 [1606] |
| Unstick | speed < 0.08 for > 1.2 s: impulse (j, 0.9)·mass, j ∈ [−0.7, 0.7] [1679] |
| Lost | after `marble_timeout` (35 s) or y < −3 → pocket −1 [1685] |
| Launch | at `launchPoint`, velocity (s, 0), s ∈ [`launch_speed_min`, `launch_speed_max`] [1443] |

- On-chain rounds launch ball i at the first tick ≥ i·66 (`autofire_delay` 0.55 s) at which fewer than
  `max_marbles_in_play` (12) marbles are in play. A marble spends ≈ 20 s on the board (≈ 14 s of it on the
  sky bridge), so with 12 in play a 100-ball round takes ≈ 200–220 s. `maxTicks` = 36 000 (300 s) is only a
  safety stop; marbles still in play then, or never launched, are lost.
- `RoundResultV2.losses` says why and where each lost marble was lost (`timeout`, `fell`, `roundEnd`,
  `unlaunched`). Diagnostics only, not hashed. Most timeouts are marbles looping through the portal.
- Storm state changes the physics (gear speed, breath timing), so scoring (§8.4) runs **inside** the
  tick loop. A landing at tick t takes effect from tick t + 1.
- Combining two colliders' coefficients: restitution `max`, friction `min` (Rapier rules; `sum` =
  Godot Physics' clamp(a + b) is available by baking it into each solid). **Not calibrated yet.**
  Measured with `npm run stats:v2` (20 rounds): pockets `1 3 5 HOARD 5 3 1` = 0.5 · 8.2 · 4.4 · 13.6 ·
  16.2 · 43.1 · 13.9 %, 7 % lost (timeouts). The right-hand skew comes from the layout (the landing deck
  as saved in main.tscn: at (1.86, 8.49), tilted 33°), not from the combine rule: every rule tried gives it.
  Next: compare against the Godot game's own landing stats (T test mode) before tuning anything.
- Golden fixture (provisional, changes with calibration): seed `000102…1e1f`, round 1 → `endTick 24109`,
  hash `26585731fdf7e945958d410c05e4b5e189bb4426ae1912703c67dd1fc640df9c`.

### 8.3 Randomness v2: one stream per ball
- `block(k) = HMAC-SHA256(key = seed, msg = round_id u64 BE ‖ ball_id u32 BE ‖ 0x02 ‖ k u32 BE)` (17 bytes).
  Each block gives 8 units `u32_be / 2^32`. A ball draws units in order: block 0 unit 0, unit 1, …, then block 1.
- Draw order per ball: launch speed first, then every jitter (breath, updraft, unstick) in tick order as it
  happens. A value in [a, b] is `a + u·(b − a)`.
- The Godot launch z-offset is dropped (2D).

### 8.4 Per-ball record, result hash, scoring
- Record per ball: `pocket` i8 (−1 lost), `bonus` u8 (points), `flags` u8 (bit 0 blessed, bit 1 jumped),
  `landedTick` u32 (`0xFFFFFFFF` if lost). Landing order = by (`landedTick`, `ballId`).
- `resultHash = SHA-256("PACHINKO-RESULT-V2" ‖ u16 BE len(version) ‖ version ‖ seed (32) ‖ u64 BE round_id
  ‖ u32 BE ball_count ‖ per ball: pocket i8 ‖ bonus u8 ‖ flags u8 ‖ landedTick u32 BE)`.
- Scoring is built: `scoreRound(result, payRulesFor(config))` and `payoutFor(bet, totalBps, balls)`
  (`physics/src/v2/score.ts`). The storm state comes from the same `afterLanding` the physics uses,
  and a test checks that both see every storm start and end at the same landings.
- Scoring, per landed ball in landing order (lost balls are skipped and don't count down the storm).
  Wins are in basis points of one ball's stake (10 000 = 1×):
  1. calm: HOARD pays `hoard_payout_x`·10 000, the other pockets 0. Storm: `storm_pocket_values[p]`·`storm_payout`·10 000.
  2. blessed + HOARD: ×2. Then, if the win > 0: + `bonus`·5 000 [1479].
  3. calm + HOARD: one more lantern. At `hoard_hits_for_storm` (4) the storm starts for `storm_marbles` (20) landings.
  4. storm: patterns [1547], in this order:
     - HOARD three times in a row pays the jackpot; the hit list clears and no other pattern is checked.
     - same pocket twice → Twin Dragons (`twin_dragons_x`), else a mirrored pair (p + q = 6) → Mirror (`mirror_x`).
     - three neighbours in order (up or down) → Staircase (`staircase_x`).
     - pockets 0 and 6 both hit this storm → Wings (`wings_x`), once per storm.
     - all 7 pockets hit this storm → Full Moon (`full_moon_x`), once per storm.

     Each pattern pays mult·10 000. After the 20th storm landing the storm ends and the lanterns reset.
  - Round payout = `floor(bet × Σ win_bps / (ball_count × 10 000))`; on-chain `scoring::total_bps` (§7.2).
- Jackpot: arcade mode keeps Godot's pool (starts at `jackpot_seed`, + ceil(bet·`jackpot_feed`) per
  marble): `jackpot: { mode: 'pool' }` reports the hit and pays 0 bps, and the arcade pays its pool.
  On-chain uses a fixed `jackpot_x` (**500** × one ball's stake, `JACKPOT_X_PROVISIONAL`), stored in the
  House as `jackpot_bps` (§7.2).
- Payout rate with the Godot values unchanged (`npm run stats:v2 -- --seeds 20`): return to player
  **≈ 492 %**, best round 10.3× the bet, worst 1.27×; 1.8 storms and 0.1 jackpots per round. The Godot
  table was balanced for free credits; the House uses it as is for now (decision of 2026-11-28), and real-money
  multipliers with a house edge are a later House setting.
