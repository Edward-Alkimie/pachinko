# Architecture: how data flows

How information moves between the major functions. **Keep this file updated**:
`physics/tests/docs.test.ts` fails if a public function of `@pachinko/physics`
isn't mentioned here.

Status: ✅ built · 🚧 next · ⏳ later

---

## 1. Big picture

```
                      docs/SPEC.md  (the shared contract)
                                │
              ┌─────────────────▼──────────────────┐
              │ physics/  (@pachinko/physics)      │  ← single source of truth
              │ config · geometry · seed · runRound│     same code everywhere
              └───────┬──────────────────┬─────────┘
          import      │                  │      import
        ┌─────────────▼──┐           ┌───▼──────────────┐
        │ frontend/      │           │ physics-service/ │◀── Kiana's verifier
        │ draw + play    │           │ re-run + check   │    (same package)
        └───────┬────────┘           └───▲──────────────┘
                │ HTTP                   │ HTTP POST /verify
                ▼                        │
        ┌────────────────────────────────┴─┐      ┌─────────────┐
        │ backend/ (Django)                │─────▶│ PostgreSQL  │
        │ rounds · results                 │      └─────────────┘
        └──────────────────────────────────┘
                ▲ seed (later from Sui: contracts/pachinko round.move)
```

Rule: **only `physics/` knows the rules of the machine.** Everyone else imports it.

---

## 2. Flow A: drawing the board ✅

> During play, `PachinkoCanvas` also draws the current frame's balls and effects (see Flow D).

```
DEFAULT_CONFIG ──┬─▶ walls / pins / kickers / zones / bells ─┐
(config.ts,      ├─▶ pockets + exitY                        ─┼─▶ drawBoard(ctx, config, scale, labels)
 sakuraLevel.ts) └─▶ pocketCentres(config) ─▶ label points  ─┘        (frontend/src/game)
                 spinners ─▶ spinnerAngle(s, tick) ─▶ drawSpinners(ctx, config, scale, tick)  (every frame)
deployment House multipliers ─▶ payTableFor ─▶ pocketTiers / formatMultiplier ─▶ labels (小/中/大, ×n)
                                                                          │
App.tsx ─▶ <PachinkoCanvas config payTable> ─▶ size/DPR ─▶ drawBoard once into an offscreen layer
```

Look only: the board is the same geometry the physics uses (machine `pachinko-v0.3.0`, the Sakura shrine
board: `docs/plans/sakura-board-design.md`); colours in `game/theme.ts`.

`validateConfig(config)` checks the config is playable (returns `[]` when valid).
`ballsPerSecond(config)` is a helper for display and tests.

---

## 3. Flow B: one round (seed → outcomes) ✅

```
seed hex ─▶ parseSeed ─▶ 32 bytes ─┐                         ✅
roundId (bigint) ──────────────────┼─▶ deriveRoundLaunches(seed, roundId, config)
                                   │     └─ for each ball: deriveLaunch
                                   │          └─ deriveBytes = hmacSha256(seed, encodeMessage(round, ball, EVENT_LAUNCH))
                                   │          └─ bytesToUnit → x, vx
                                   ▼
                        Launch[] {ballId, tick, x, y, vx, vy}
                                   │
                                   ▼                          ✅
              initPhysics() once, then runRound(seed, roundId, config, { recordEvery })
                ├─ build Rapier world: walls (polylines), pins, kickers; spinners (kinematic)
                ├─ every tick: spawn → spinners to ω·(tick+1)·dt → push zones + nudge → world.step()
                ├─ ball below exitY → outcome = pocket id (by x)
                └─ tick == maxTicks → remaining balls = -1
                                   │
                                   ▼
              { outcomes[], landedAtTick[], endTick, resultHash = hashRoundResult(...), frames[] }
```

Helpers: `randomSeedHex()` (a random seed for tests and tools; real rounds get theirs from Sui), `seedToHex()`, `SEED_BYTES`.

---

## 3b. Flow D: playing a round in the browser ✅

```
OnchainPanel: seed on-chain (Flow G)       Replay form ─▶ checkSeed / checkRoundId
       └──────────────┬───────────────────────────────┘
                      ▼
          useRound.start(seedHex, roundId)
            status = simulating
            initPhysics() → runRound(seed, roundId, config, { recordEvery: 2 })
            status = playing; requestAnimationFrame loop:
              tick = tickAt(now − startedAt, 120)          (stops at endTick → done)
                      │
        App passes { result, tick } to <PachinkoCanvas>, which draws each frame:
          static layer → pocketGlow(landingEvents) → trailFor → drawBalls(frames[frameIndexAt(tick)])
            → particlesFor (sparks) → drawScoreDisplays(liveScore)       (game/effects.ts, drawEffects.ts)
          landedBetween(previous tick, tick) → playLanding chimes; bell rings reach CHANCE_RINGS (10) → playChanceTune(pickChanceTune()); endTick → playFanfare   (game/sound.ts)
        App derives from { result, tick }:
          tallyAt(outcomes, landedAtTick, tick) ─▶ <ResultPanel tally>   (+ operator's claimed counts once done)
          status == done ─▶ show resultHash
```

The board is the reference result: it is simulated here from the seed (on-chain seeds come from Sui
randomness), and it is what the operator must report. The UI says "board" for it everywhere, and every ✓/✗
means "same as the board". The operator's claim is shown against it: its hash as soon as it is submitted, its
pocket counts only once the balls are down.

## 3c. Flow E: accounts (backend) ✅

```
frontend                                     Vite dev proxy           backend/apps/users
App ─ useAuth() ─▶ services/auth.ts ──▶ <base>api/* ──▶ :8000/api/* (Django + DRF, session cookie)
        │            fetchMe / login / register / logout   (sets Origin = backend)
        └▶ <AuthPanel state + actions>: form when signed out, "Signed in as …" when signed in

production (Railway, docs/DEPLOY_RAILWAY.md): no Vite proxy. Django serves the built page itself
(WhiteNoise, FRONTEND_DIST → /), so <base>api/* is the same origin and the session cookie still works.

calls                                        backend view
GET  /api/auth/csrf      ──────────▶ CsrfView      sets csrftoken cookie
POST /api/auth/register  ──────────▶ RegisterView  RegisterSerializer → validate_password → create_user → login
POST /api/auth/login     ──────────▶ LoginView     authenticate → login   (bad user/password: same 400)
POST /api/auth/logout    ──────────▶ LogoutView    204
GET  /api/auth/me        ──────────▶ MeView        { id, username }  (403 when logged out)
```

- Writes send header `X-CSRFToken: <csrftoken cookie>`. Register/login are CSRF-checked
  and rate-limited per client IP (`AUTH_THROTTLE_RATE`, default `10/min`, scope `auth`;
  `DJANGO_NUM_PROXIES` = trusted proxies, 0 ignores `X-Forwarded-For`).
- Usernames are Unicode-normalized (NFKC) before the uniqueness check and on login.
- Passwords: Django hashing + the 4 standard password validators. Responses never include them.
- Database: SQLite (`backend/db.sqlite3`) unless `POSTGRES_HOST` is set, then PostgreSQL.
- `services/auth.ts` adds `X-CSRFToken` from the cookie on every POST (gets the cookie from
  `/auth/csrf` first if missing); backend errors become `ApiError {status, message, fieldErrors}`.
- Playing a round does not need an account yet.
- Contract for other code: `docs/SPEC.md` §5.
- Not yet: Sui wallet link / balance. Note for later: JSON-RPC is **off** on public testnet
  full nodes (checked 2026-11-17); use GraphQL `https://graphql.testnet.sui.io/graphql`
  (`address(address){ balance(coinType:"0x2::sui::SUI"){ totalBalance } }`) or gRPC.

## 4. Flow C: playing and verifying a round 🚧 (physics-service ✅, backend ⏳)

```
frontend                      backend (Django)              physics-service
────────                      ────────────────              ───────────────
POST /api/rounds/      ──────▶ create Round, seed
                       ◀────── { roundId, seed }
runRound(seed) locally
play frames on canvas
POST /api/results/     ──────▶ store client outcomes ─────▶ POST /verify {seed, roundId,
  { roundId, outcomes }                                          configVersion, outcomes}
                                                              parseVerifyRequest (400/409)
                                                              verifyRound: runRound again
                                                              compareOutcomes per ball
                              store check + mismatches ◀──── { ok, mismatches[],
                                                                serverOutcomes, resultHash }
                       ◀────── verified result
```

Server outcome wins on any mismatch. Contract: `docs/SPEC.md` §6.
Same check offline: `npm run replay -- <seed> [roundId]` prints the outcomes and hash.

---

## 4b. Flow F: deploy, and the contract calls of one round ✅

```
caller (deploy.ts once; then Flow G)          contracts/pachinko (Move)         events read
────────────────────────────────────          ─────────────────────────         ───────────
deploy:testnet → chain/src/deployments/<PACHINKO_DEPLOYMENT>.json
  publish (tx.publish)               ──────▶ init: AdminCap, shared Game
  setUpHouse                         ──────▶ set_config_version, issue_operator_cap, create_house; fund_house
a round (player + operator, Flow G)
createRound(bet coin)                ──────▶ round::create_round      → BET_LOCKED    RoundCreated (round_id, config_version)
drawSeed (separate tx)               ──────▶ round::draw_seed(Random, Clock) → SEEDED SeedDrawn (seed, submit_deadline_ms)
runRound(seed, round_id)  (physics/, off-chain)
submitResult(outcomes, hash, bond)   ──────▶ verification::submit_result → SUBMITTED  ResultSubmitted (deadline_ms)
                                              └─ result_hash = sha2_256(SPEC §3 bytes) must match
wait until deadline_ms
finalize                             ──────▶ verification::finalize → active_pockets(seed) → pay_out → FINALIZED   Finalized (payout), PayoutCapped if the treasury ran out
```

Dispute path (Move tests; live in Flow G with `OPERATOR_CHEAT`): `challenge` before `deadline_ms` → CHALLENGED →
`resolve_by_admin(correct outcomes)` → loser's bond to winner → FINALIZED. Details: `docs/CONTRACTS.md`.

## 4c. Flow G: connected round ✅ (browser wallet → operator → payout)

```
player (OnchainPanel or bet:testnet)            Sui testnet                     physics-service operator (npm run operator)
createRoundTx → sign ──────────────────────▶ create_round → BET_LOCKED ─────▶ tick: listEvents(RoundCreated) → new round
                                                                               nextAction(fetchRound) = drawSeed → drawSeedTx
fetchRound every 2 s: status / seed  ◀─────── SEEDED ◀─────────────────────────  nextAction = submit → runRound(seed) → submitResultTx
replay hash vs fetchSubmission hash           SUBMITTED (window) ◀──────────── nextAction = wait until deadline + 3 s
  └─ challengeTx (player decides) ─────────▶ CHALLENGED ─────────────────────▶ nextAction = drawCommittee → selectCommitteeTx → committee votes → nextAction = settle → settleDisputeTx; undecided at the vote deadline: arbiter fallback → resolveByAdminTx
findFinalized + findResolved → net  ◀──────── FINALIZED ◀───────────────────── nextAction = finalize → finalizeTx
```

In the browser, `useOnchainRound` passes the seed to the normal `useRound.start(seed, round_id)`, so an on-chain
round plays on the same board as a local one. `start` resolves with the result only once playback ends, and
`stageOf` holds every chain result back until then, so the panel never shows the outcome before the balls land.
Then the panel compares the replay hash with the submitted one (`replayCheck`) and shows **Challenge** while the
window is open. Once the round is final, `settledCheck` turns that check into what paid out
(overturned / upheld after a challenge; unchallenged / paid without one), so a resolved mismatch no longer shows as an open ✗.
The panel words it as "this page's replay" and shows the `npm run replay` command (`ReplayCommand`) for a check that
doesn't trust the page. `ResultHashes` prints both hashes: the operator's as soon as it is submitted (a hash reveals
nothing while the balls fall), the replay's when they land. The wallet signs the bet and, if the player chooses, the challenge.

The operator keeps no state of its own: it reads each round's status before every step, so a restart
picks up where it stopped. A `Challenged` event wakes it: it draws the committee, then settles once that has
decided (`settleDecidedTx`); if the committee never does, the arbiter fallback takes over.

**Committee** (`npm run verifier`, keys in `VERIFIER_PRIVATE_KEYS`): `listEvents(Challenged)` → the operator draws 3
with `sui::random` (`selectCommitteeTx`; a verifier does if it hasn't within 10 s) → each drawn key: `runRound(seed)` → `voteTx(outcomes)`. Two
matching votes decide, and voting closes. The operator then settles in its own transaction (`Resolved.by_committee = true`),
so every verifier pays about the same gas to vote and Sui's storage refund goes to the operator; if it hasn't by the vote
deadline, a drawn verifier settles instead. Demo: `npm run verifier:cheat`
makes one key vote first with a wrong result (`lyingOutcomes`: the operator's result if it is forged, else a made-up
one), so the honest quorum slashes it (`VerifierSlashed`: 1/10 of its stake, it stays in the pool); no vote is accepted after the deciding one. The settlement removes the
`Dispute` object, so the browser reads the final votes back with `findCommitteeVotes` and keeps them on screen.

**Arbiter** (fallback; same process, when the key also holds the `AdminCap`): `listEvents(Challenged)` → wait
for the dispute's vote deadline (+ 3 s) → round still CHALLENGED (the committee did not decide) → `runRound(seed)`
→ `resolveByAdminTx(true outcomes)`. The contract compares hashes, gives both bonds to the honest side and pays
the player from the true outcomes. Operator and arbiter take turns in one
loop, one transaction at a time, so they never compete for the key's gas coin.

## 4d. Flow H: on-chain activity (Activity view) ✅

```
App #activity ─▶ <ActivityPanel deployment client onVerify>
                    │ useActivity(client, packageId)
                    ▼
  fetchActivity(after = cursor)  (chain/activity.ts)
    one scan per ROUND_ENTRY_FUNCTIONS (create_round … finalize, refund_unsubmitted), in parallel:
      client.core.listTransactions({ function: pkg::module::fn, include: events, after })
        → successful txs: digest · checkpoint · timestampMs · sender · parseActivityEvent(events) (round events + VerifierSlashed)
    → mergeActivity (once per digest, by checkpoint) + a cursor per function
                    │  every 10 s (and Refresh): only the new transactions
                    ▼
  roundsFrom(txs)  (frontend/onchain/activity.ts, pure) → RoundActivity per round, newest first:
    player · bet · status (waitingSeed / seeded / submitted / challenged / paid / refunded) · payout · steps
    (each vote: ✓ correct · earned / ✗ wrong · slashed; whose bond was lost) · rewards · playerNet (bet, payout / refund, bond won = award − own bond, or bond lost)
                    │
     "Mine" (connected wallet): involves(round, wallet) → walletTotals (spent, received, net before gas)
                    ▼
  table row per round ─(open)─▶ each step: label · amount · sender (or slashed verifier) · time · Suiscan tx link · player net
                                 "Check this round on Verify" → #verify/<round>   ·   Round object ↗
```

The node only pages a transaction list filtered by one fully qualified function (a package-wide filter
can't take a cursor), hence one scan per entry function. A new entry function that emits round events
must be added to `ROUND_ENTRY_FUNCTIONS`; `chain/tests/activity.test.ts` checks the list against `transactions.ts`.
The board is hidden on this view but stays mounted, so a round being played keeps going.

---

## 5. Function index

### `physics/` (shared)

| Function | File | Input → Output | Used by | Status |
|---|---|---|---|---|
| `DEFAULT_CONFIG` | config.ts | — → `MachineConfig` (frozen): machine `pachinko-v0.3.0`, Sakura's board from sakuraLevel.ts | everything | ✅ |
| `validateConfig` | config.ts | config → `string[]` problems | tests, (later) startup | ✅ |
| `spinnerAngle` | config.ts | (spinner, tick, tickHz) → ω · tick · dt | runRound, drawSpinners | ✅ |
| `ballsPerSecond` | config.ts | config → number | App, tests | ✅ |
| `pocketCentres` | geometry.ts | config → `{id,x,y}[]` (just below exitY) | drawBoard | ✅ |
| `parseSeed` / `seedToHex` | seed.ts | hex ⇄ 32 bytes | frontend, service, verifier | ✅ |
| `randomSeedHex` | seed.ts | — → hex seed | tests, tools | ✅ |
| `encodeMessage` | seed.ts | (round, ball, event) → 13 bytes | deriveBytes | ✅ |
| `hmacSha256` | seed.ts | (key, msg) → 32 bytes | deriveBytes | ✅ |
| `deriveBytes` | seed.ts | (seed, round, ball, event) → 32 bytes | deriveLaunch | ✅ |
| `bytesToUnit` | seed.ts | (bytes, offset) → [0, 1) | deriveLaunch | ✅ |
| `deriveLaunch` | seed.ts | (seed, round, ball, config) → `Launch` | deriveRoundLaunches | ✅ |
| `deriveRoundLaunches` | seed.ts | (seed, round, config) → `Launch[]` | runRound | ✅ |
| `EVENT_LAUNCH`, `SEED_BYTES` | seed.ts | constants | seed.ts, tests | ✅ |
| `initPhysics` | runRound.ts | — → Promise (loads Rapier WASM once) | frontend, service, verifier | ✅ |
| `runRound` | runRound.ts | (seed, roundId, config, {recordEvery}) → `RoundResult` | frontend, service, verifier | ✅ |
| `OUTCOME_NONE` | runRound.ts | constant `-1` (ball never landed) | everyone reading outcomes | ✅ |
| `encodeRoundResult` | hash.ts | {version, seed, roundId, outcomes} → bytes | hashRoundResult, (later) contract | ✅ |
| `hashRoundResult` | hash.ts | same → SHA-256 hex | runRound, backend, verifier | ✅ |
| `activePockets` / `ACTIVE_POCKETS` | pockets.ts | (seed, roundId, pocketCount) → the round's 3 paying pockets, ascending (SPEC §8; same as `verification::active_pockets`) | contract mirror, (next) frontend | ✅ |

### `frontend/`

| Function / component | File | Does | Status |
|---|---|---|---|
| `App` | App.tsx | Play / Verify / Activity views over one board (all stay mounted; `#verify/<round>` opens Verify, `#activity` Activity, where the board is hidden). Play: AuthPanel, Banzuke, OmikujiCard (left), OnchainPanel scroll + Board result (right), one round from `usePlayRound`, tray + 打つ handle under the cabinet. Verify: YourRounds (left), VerifyPanel scroll (right) with its own seed form; with no deployment, the replay form ("Advanced: replay any seed") + Board result. Board caption (simulated here from the seed; the operator must report it); Board result under both; passes {result, tick} and the deployment's pay table to the board, derives the tally; collects operator claims from the panels (`reportClaim`, keyed by seed + round) for the Board result. Sakura cabinet shell (`docs/plans/sakura-frontend.md`): title + 遊ぶ / 検証 / 活動 tabs, status lamp (round, state, balls landed), red topper with the 勝 WIN display (`liveScore` × pay table), cabinet body with lanterns around the board; view panels left, Board result right | ✅ |
| `useStageScale` / `stageLayout` | hooks/useStageScale.ts | window size → layout: ≥ 1000 px wide, the 1920×1080 stage scaled by the tighter side; narrower, one stacked column at scale 1 | ✅ |
| `PachinkoCanvas` | game/PachinkoCanvas.tsx | the machine: canvas (DPR), static board cached offscreen (redrawn once the pixel fonts load), then per frame glow, trails, balls, sparks, score displays; landing chimes + end fanfare; sound on/off switch; honours `prefers-reduced-motion` | ✅ |
| `drawBoard` / `boardPixelSize` / `drawSpinners` | game/drawBoard.ts | paints machine v0.3.0 in board units × scale (plain Sakura palette until the art step): navy face, polyline walls and rails, gold pins, red kickers, bell rings, push zones, pocket bands at exitY with 小/中/大 + multiplier labels; `drawSpinners` turns each spinner to `spinnerAngle` every frame; every position from the physics config | ✅ |
| `drawBalls` | game/drawBoard.ts | paints the balls of one frame on top (cream pixel ball, ink rim, glint) | ✅ |
| `payTableFor` / `activeFor` / `pocketTiers` / `pocketLabels` / `tierOf` / `formatMultiplier` | game/payTable.ts | deployment House multipliers → pay table; seed + round → the round's active pockets (`activePockets`); per-pocket tier (大 active / 小 inactive during a round) and label (multiplier on active pockets, `×0` on the rest, `?` before a round) (display only; the contract pays). On the art board `drawArtPockets` (game/drawArt.ts) paints the gold chest on active pockets only, every chest brown before a round | ✅ |
| `landingEvents` / `pocketGlow` / `particlesFor` / `trailFor` / `landedBetween` / `liveScore` | game/effects.ts | pure effect state from {result, tick}: recent landings, glow, deterministic sparks, trails, balls landed + winnings (contract payout rule) | ✅ |
| `drawPocketGlow` / `drawTrails` / `drawParticles` / `drawScoreDisplays` | game/drawEffects.ts | paints the effects and the 玉 / 勝 Sakura LCD displays | ✅ |
| `playLanding` / `playFanfare` / `playChanceTune` / `setMuted` | game/sound.ts | Web Audio plucks (in-sen scale); when the bells reach 10 rings (大当たり CHANCE!, display and sound only) a random Japanese tune from `CHANCE_TUNES` (game/tunes.ts: 16 tunes of 8–15 s, koto / flute / kane / taiko, picked by `pickChanceTune`, never twice in a row), cut off on mute; landing plucks drop to PLUCK_UNDER_TUNE (25 %) while it plays; unlocked on first pointer press; mute remembered in localStorage | ✅ |
| `tickAt` / `clockTickAt` / `frameIndexAt` / `ballsAt` / `tallyAt` / `countOutcomes` / `ballsLaunched` | game/playback.ts | real time → tick (the replay clock: anchor, speed, pause) → frame to show, minus balls already landed by that tick (`ballsAt`: frames are recorded every 2 ticks, so the last ball of a round ending on an odd tick would otherwise stay drawn); pocket counts so far; final counts per pocket + never landed (operator's claim); balls launched by a tick (tray) | ✅ |
| `useRound` | hooks/useRound.ts | start(seed, roundId): runRound, then rAF playback; status idle → simulating → playing → done / error; resolves with the `RoundResult` when playback ends (null if cut short). `controls`: pause / resume, speed 1× / 4× / 16×, seek(tick), restart over the replay clock (`clockTickAt`); the round is simulated up front, so the result and hash never depend on how it was watched | ✅ |
| `BetPicker` | components/BetPicker.tsx | Play view, inside the ball tray (in place of its ball icons; `BallTray` takes it as children): bet chips 0.01 / 0.05 / 0.1 SUI + a custom amount; a bet above what the house can cover is rejected (marked red, "Bet too high", 打つ off); locked while a round is in flight | ✅ |
| `useBetLimit` | hooks/useBetLimit.ts | `fetchHouseTreasury` now, every 30 s and after each round settles → the largest bet the house can cover | ✅ |
| `parseSui` / `formatBetSui` / `maxBetMist` / `betProblem` / `BET_PRESETS_MIST` / `MIN_BET_MIST` | onchain/bet.ts | (pure) typed SUI ⇄ MIST; max bet = treasury × 10 000 / (largest multiplier − 10 000) (2.17× → treasury ÷ 1.17); min 0.001 SUI; why a bet can't be placed | ✅ |
| `ReplayBar` | components/ReplayBar.tsx | Verify view, in the tray under the cabinet: ▶ / ❚❚, ⟲, 1× / 4× / 16×, seek slider, `s / s` position; off until a round is on the board | ✅ |
| `ResultPanel` | components/ResultPanel.tsx | **Board result**: status, landed count, tally bars, never-landed row, round, seed and board hash (Copy); once the balls are down, the operator's claimed counts in an Operator column (differences red, summary line) | ✅ |
| `SeedInput` | components/SeedInput.tsx | replay form; validates with `checkSeed` / `checkRoundId` (lib/validation.ts) | ✅ |
| `BOARD_COLORS` | game/theme.ts | colours | ✅ |
| `API_URL` | services/api.ts | backend base URL: `<base>api` (Vite proxy) unless `VITE_API_URL` | ✅ |
| `fetchMe` / `login` / `register` / `logout` / `walletChallenge` / `linkWallet` / `unlinkWallet` / `fetchWalletLinks` | services/auth.ts | accounts API calls (SPEC.md §5), the user with its linked `wallet`, the wallet link and the public linked-wallet list; CSRF header; `ApiError` | ✅ |
| `readCookie` / `ApiError` | services/auth.ts | cookie lookup; failed request (status 0 = unreachable) | ✅ |
| `useAuth` | hooks/useAuth.ts | sign-in state: loading → anonymous / authenticated; login, register, logout, clearError; linkWallet(address, sign): challenge → the wallet signs → link → reload the account; unlinkWallet | ✅ |
| `AuthPanel` | components/AuthPanel.tsx | 絵馬 plaque: login/register form (two modes) or "signed in as …" + Log out; the linked wallet + unlink, or **Link connected wallet** (App signs with dApp Kit `signPersonalMessage`) | ✅ |
| `rankPlayers` / `rankTitle` | game/ranking.ts | (pure) Activity rounds + linked wallets → per-wallet rounds, wagered, net; ranked by net SUI or rounds; names; top N + your row; sumo titles | ✅ |
| `Banzuke` / `BanzukeLive` | components/Banzuke.tsx | Play view, under the plaque (signed in): 番付 top 10 by net SUI / rounds from `useActivity` + `fetchWalletLinks`, your row pinned | ✅ |
| `usePlayRound` | hooks/usePlayRound.ts | the page's one on-chain round (`useOnchainRound` + connected account + `stageOf` + busy + `settlement`), called once by App and shared by the 打つ handle, the omikuji card and OnchainPanel; passes the operator's outcomes to App (`onClaim`); null when no deployment is set | ✅ |
| `LaunchHandle` / `BallTray` | components/PlayControls.tsx | under the cabinet (Play view): the 打つ handle plays the round on click or Space (not while typing in a field, on another button, held down, or disabled; the reason shows under it); the tray shows balls not yet launched (`ballsLaunched`) | ✅ |
| `OmikujiCard` | components/OmikujiCard.tsx | おみくじ wallet card: WalletPanel, then BET / PAYOUT (+ bond line) and 吉 NET from `settlement`, dashes until final | ✅ |
| `OnchainPanel` | components/OnchainPanel.tsx | Play view, right: the 検証 "this round" scroll (round steps as seal stamps, 印 / 否 hanko once paid) with the round's progress from `usePlayRound`: `RoundSteps`, status by `stageOf`, the check worded against the board (`settledCheck`), `ResultHashes`, `ReplayCommand`, **Challenge** with a seconds-left countdown, the committee and its votes, **refund my bet** after a missed submit deadline, round / bet / challenge / refund links, verdict; off with a reason when no deployment is set | ✅ |
| `RoundSteps` / `roundSteps` | components/RoundSteps.tsx, onchain/roundSteps.ts | stage → Bet · Seed · Balls · Operator · Window/Committee · Paid (or Refunded), each done / current / todo | ✅ |
| `ResultHashes` | components/ResultHashes.tsx | OnchainPanel: Board hash (once the balls land), Operator submitted (as soon as it is on-chain) and Paid on (once final), the last two marked ✓/✗ against the board | ✅ |
| `CopyValue` / `ReplayCommand` | components/CopyValue.tsx | long value shown shortened (full on hover) + Copy of the full value; the copyable `npm run replay -- <seed> <round>` line (Verify page, OnchainPanel) | ✅ |
| `WalletPanel` | components/WalletPanel.tsx | "Connect <wallet>" per Sui wallet (dApp Kit `useWallets`), or address (explorer link) + Copy + Disconnect | ✅ |
| `useOnchainRound` / `phaseFor` | hooks/useOnchainRound.ts | play(betMist): wallet signs `createRoundTx` (the round keeps its `betMist`) → poll `fetchRound` (failed reads retried; keeps `submitDeadlineMs`) → `onSeed` once the seed is on-chain (replay playing → done / interrupted) → `fetchSubmission` (deadline, hash) → `fetchDispute` + `fetchSubmission` while challenged (votes are compared with the submitted result) → `findFinalized` + `findResolved` + `findPayoutCapped` (payout, verdict, house couldn't cover), and `findCommitteeVotes` if it was challenged (the settled votes stay shown); `challenge()` / `refund()` sign `challengeTx` / `refundUnsubmittedTx`; `replayAgain()`; phases idle → signing → waitingSeed → waitingResult → verifying → challenged → final / refunded / error | ✅ |
| `stageOf` / `replayCheck` / `canRefund` / `committeeVotes` | hooks/useOnchainRound.ts | (pure) what the panel shows: `playing` while the board animates, else the chain phase; replay vs submitted → match / mismatch / unavailable; refund allowed (seeded, past the submit deadline); each drawn verifier's vote vs the operator's submitted result → waiting / matchesOperator / differsFromOperator | ✅ |
| `settlement` | onchain/settlement.ts | (pure) finished round → the wallet's lines (bet, payout, and if it challenged: bond won = award − own bond, or bond lost; or bet + refund) and net | ✅ |
| `VerifyPanel` | components/VerifyPanel.tsx | Verify page as the Sakura 検証 scroll: **Round no.** lookup, or **Seed + Round** pasted (proves only the replay); the four-step checklist (`verifyChecklist`) with the 印 / 否 seal (`sealOf`); balls per pocket from the board (`board` prop) once it shows this round, the round's active pockets in gold; the chain record below. Round number → what the chain records (round / player / bet / seed, Operator submitted / Payout used hashes with **Copy**, challenger, committee votes, verdict, payout or refund) and the round plays on the board by itself; when the balls land, that replay's hash is the check (This page's replay row, ✓/✗ marks, summary verdict). A board busy with another round (not a Verify replay) waits for **Replay on the board**; `ReplayCommand` for a check that doesn't trust the page | ✅ |
| `useVerifyRound` | hooks/useVerifyRound.ts | verify(n): `findRoundByNumber` → `fetchRound` + `fetchRoundHistory`; replayOnBoard(): `playOnBoard(seed, round_id)` (App's `useRound.start`) resolves with the replay hash once the balls land → `replayHash` (replay none → playing → done / interrupted); `ownReplayPlaying` | ✅ |
| `verdictOf` / `paidHash` / `parseRoute` / `routeHash` | onchain/verify.ts | (pure) round status + history + replay → verified / caught / upheld / unchallenged (wrong result, nobody challenged) / paidMismatch (wrong even after a challenge) / refunded / inProgress; the `#verify/<round>` and `#activity` routes | ✅ |
| `verifyChecklist` / `sealOf` | onchain/verify.ts | (pure) seed drawn, replay hash, submitted and paid hashes, refunded → the four checks (seed from Sui randomness, replayed in your browser, matches the operator, paid on-chain) each ok / bad / wait / n/a (a pasted seed: only the replay applies); seal on when all pass, 否 when any fails | ✅ |
| `YourRounds` / `YourRoundsLive` | components/YourRounds.tsx | Verify view, left: 履歴 the connected wallet's rounds from `useActivity`, newest first, with net; a click verifies one | ✅ |
| `ActivityPanel` | components/ActivityPanel.tsx | Activity view (Flow H): every round on the deployment, newest first (round, when, player, bet, status, payout); a row opens into its transactions (label, amount, sender or slashed verifier, time, Suiscan tx link) and the player's net with **Check this round on Verify** and the Round object link; **All rounds / Mine** (connected wallet) with its totals; Package / House links; Refresh | ✅ |
| `useActivity` | hooks/useActivity.ts | `fetchActivity` on mount, then every 10 s after the saved cursor → `mergeActivity`; one read at a time; a failed read keeps what was shown; → `roundsFrom` | ✅ |
| `roundsFrom` / `involves` / `walletTotals` / `timeAgo` | onchain/activity.ts | (pure) activity txs → `RoundActivity` per round (status, payout, challenge, resolution and by whom, committee, slashes, `rewards` = (both bonds − award + slashed) ÷ correct voters, `playerNet`, steps with each vote's verdict); does a wallet take part; its spent / received / net (same lines as `settlement`, plus a verifier's slash or reward); `5 min ago` | ✅ |
| `ONCHAIN` / `selectDeployment` | onchain/deployment.ts | `VITE_PACHINKO_DEPLOYMENT` → that `chain/src/deployments/*.json` (Vite glob), or off + reason | ✅ |
| `getDAppKit` | onchain/dappKit.ts | dApp Kit instance for testnet (gRPC client, Slush web wallet), created on first use | ✅ |

### `physics-service/`

| Function | File | Does | Status |
|---|---|---|---|
| `createApp` | src/app.ts | HTTP: `GET /health`, `POST /verify` (400 / 409 / 413 checks, 16 KiB body limit) | ✅ |
| `parseVerifyRequest` | src/verify.ts | untrusted body → `VerifyRequest` (seed, roundId, configVersion, 100 outcomes) or error | ✅ |
| `verifyRound` | src/verify.ts | re-run `runRound` on the server → `{ ok, mismatches, serverOutcomes, resultHash }` | ✅ |
| `compareOutcomes` | src/verify.ts | (server, client) → balls that differ `{ballId, client, server}` | ✅ |
| `parseSeedHex` / `parseRoundId` | src/parse.ts | shared input checks (seed hex, u64 round id) → `Parsed<T>` | ✅ |
| `parseReplayArgs` / `replayReport` | src/replay.ts | replay CLI: args → report (end tick, hash, pocket tally, outcomes) | ✅ |
| replay CLI | src/cli.ts | `npm run replay -- <seed> [roundId]` | ✅ |
| `PORT` | src/config.ts | port from `PHYSICS_SERVICE_PORT` (validated) | ✅ |
| `nextAction` | src/operator/nextAction.ts | on-chain `RoundView` (+ deadline) / `DisputeView` → `drawSeed` / `submit` / `wait` / `finalize` / `drawCommittee` (challenged) / `settle` (committee decided) / `drop` (pure) | ✅ |
| `arbiterAction` | src/operator/nextAction.ts | on-chain `RoundView` + `DisputeView` → `wait` (until deadline + 3 s) / `resolve` (still undecided, same physics version) / `drop` (pure) | ✅ |
| `settleDecidedTx` | src/settleDispute.ts | decided `DisputeView` → `settleDisputeTx` with the outcomes behind the winning hash (the operator's result, else the replay) | ✅ |
| `createRoundFeed` → `next` | src/operator/roundFeed.ts | object ids of rounds in new events of one type (oldest-first cursor) | ✅ |
| `createOperator` → `tick` | src/operator/operator.ts | poll `RoundCreated` and `Challenged` events, advance each round one tx at a time, retry failures after 30 s | ✅ |
| `createArbiter` → `tick` | src/operator/arbiter.ts | poll `Challenged` events; after the vote deadline, re-run any round still undecided and `resolve_by_admin` with the true outcomes; retry failures after 30 s | ✅ |
| `parseCheat` / `forgeOutcomes` | src/operator/cheat.ts | demo only: `OPERATOR_CHEAT=shortchange` → every ball reported as never landed; the operator submits them with a matching hash | ✅ |
| operator CLI | src/operator/main.ts | `npm run operator`: checks the key owns the `OperatorCap` (and runs the fallback arbiter if it also owns the `AdminCap`), polls every 2 s (Flow G) | ✅ |
| `verifierAction` | src/verifier/nextVote.ts | on-chain `RoundView` + `DisputeView` + own address → `select` (no committee 10 s after the challenge) / `vote` (drawn, not voted) / `wait` (operator's turn to settle) / `settle` (it missed the vote deadline) / `done` (pure) | ✅ |
| `createVerifier` → `tick` | src/verifier/verifier.ts | poll `Challenged` events; draw the committee if the operator hasn't; every drawn key re-runs the round and votes until 2 match; settles if the operator hasn't by the vote deadline; with a `cheater`, that key votes first with `lyingOutcomes` (reads `fetchSubmission`); retry failures after 30 s | ✅ |
| `parseCheatIndex` / `lyingOutcomes` | src/verifier/cheat.ts | demo only: `VERIFIER_CHEAT_INDEX` (1-based, default last) → cheating key; honest + submitted outcomes → a wrong vote (copy a forged submission, else every ball "never landed") | ✅ |
| verifier CLI | src/verifier/main.ts | `npm run verifier`: keys from `VERIFIER_PRIVATE_KEYS`, reports which are in the pool, polls every 2 s; `npm run verifier:cheat` (`--cheat`) marks the cheating key and warns unless the pool is exactly 3 | ✅ |
| `loadRepoEnv` / `testnetClient` / `runUntilStopped` / `log` | src/onchain.ts | start-up shared by the operator and verifier CLIs: .env, gRPC client, one-role-at-a-time loop | ✅ |

### `backend/` (Django)

| Function / view | File | Does | Owner | Status |
|---|---|---|---|---|
| `User` | apps/users/models.py | custom user (AbstractUser; extra fields go here later) | Kevin | ✅ |
| `RegisterSerializer` / `LoginSerializer` / `UserSerializer` | apps/users/serializers.py | request/response shapes; password write-only | Kevin | ✅ |
| `CsrfView` `RegisterView` `LoginView` `LogoutView` `MeView` | apps/users/views.py | `/api/auth/*` (Flow E) | Kevin | ✅ |
| rounds API | apps/rounds/ | create round + seed | Kevin | ⏳ |
| results API + `physics_client.py` | apps/results/ | store outcomes, call physics-service `/verify` | shared | ⏳ |
| verification API | `apps/verification/` (not created) | challenges, arbitration, payout status — URL prefix `/api/verification/` reserved | **Kiana** | ⏳ |

Ownership: Kevin keeps to `apps/users` and `apps/rounds`; Kiana owns anything under
`apps/verification` and `/api/verification/`. `apps/results` is shared — agree on changes first.

### `contracts/pachinko/` (Sui Move) ✅
Design + state machine: `docs/CONTRACTS.md`. Shared interface: `docs/SPEC.md` §7.

| Function | Module | Does | Owner | Status |
|---|---|---|---|---|
| `create_round` | round | lock bet in a new shared `Round` (→ BET_LOCKED), copies `config_version` + `submit_window_ms`, emit `RoundCreated` | Kevin | ✅ |
| `draw_seed` | round | non-public `entry`; 32 bytes from `sui::random` (→ SEEDED), sets `submit_deadline_ms`, emit `SeedDrawn` | Kevin | ✅ |
| `refund_unsubmitted` | round | no result by `submit_deadline_ms`: bet back to the player (SEEDED → REFUNDED), emit `Refunded` | Kevin (written by Kiana) | ✅ |
| `set_config_version` / `set_submit_window` | round | admin: physics version / submit window for new rounds | Kevin | ✅ |
| `mark_submitted` / `mark_challenged` / `finalize_unchallenged` / `finalize_disputed` | round | `public(package)` status transitions used by `verification` | Kevin | ✅ |
| `issue_operator_cap` / `create_house` / `fund_house` / `withdraw_house` | verification | admin setup: operator, payout table, bonds, window, treasury | Kiana | ✅ |
| `submit_result` | verification | operator posts outcomes + hash (checked with `result_hash`), locks bond, starts window (→ SUBMITTED) | Kiana | ✅ |
| `challenge` | verification | anyone locks a bond before `deadline_ms` (→ CHALLENGED), opens the `Dispute` | Kiana | ✅ |
| `join_pool` / `leave_pool` | verification → committee | verifiers stake into / leave the `House` pool | Kiana | ✅ |
| `select_committee` (entry, `Random`) | verification → `committee::draw` | draws 3 verifiers (not operator, challenger, player), separate tx after the challenge | Kiana | ✅ |
| `vote` | verification → `committee::record_vote` | drawn verifier posts outcomes; only records the vote (2 matching hashes decide) | Kiana | ✅ |
| `settle_dispute` | verification | pays out a decided dispute via `resolve` (→ FINALIZED): only the round's operator until the vote deadline, then anyone | Kiana | ✅ |
| `finalize` | verification | after the window: `pay_out`, operator bond back (→ FINALIZED) | Kiana | ✅ |
| `resolve_by_admin` | verification | fallback after the vote deadline, only if the committee is undecided: admin posts correct outcomes → `resolve` | Kiana | ✅ |
| `resolve` → `committee::settle` | verification, committee | hash compare decides; bonds (committee: winner + half the loser's; fallback: winner takes both); rewards and slashes the drawn verifiers; `pay_out` (→ FINALIZED) | Kiana | ✅ |
| `active_pockets` | verification | (seed, round_id, pocket_count) → the round's 3 paying pockets (same as physics `activePockets`) | Kiana | ✅ |
| `pay_out` | verification | payout rule: Σ multipliers of the balls in the round's active pockets (SPEC §8); if the treasury can't cover it, the player gets the whole treasury (`PayoutCapped`) | Kiana | ✅ |
| `result_hash` | verification | SPEC §3 bytes → `sha2_256` (same as `hashRoundResult`) | Kiana | ✅ |
| `submitted_hash` / `treasury_value` / `pool` / `dispute` | verification | reads: stored result hash, house balance, verifier pool, open dispute | Kiana | ✅ |

### `chain/` (`@pachinko/chain`, shared Sui code)

| Function | File | Input → Output | Used by | Status |
|---|---|---|---|---|
| `parseDeployment` | deployment.ts | JSON → checked `Deployment` (ids + House settings) | everything | ✅ |
| `deploymentName` / `loadDeployment` / `saveDeployment` / `deploymentNames` | node.ts (`@pachinko/chain/node`) | `PACHINKO_DEPLOYMENT` → `deployments/<name>.json` (one per teammate) | scripts, operator | ✅ |
| `createRoundTx` / `drawSeedTx` / `refundUnsubmittedTx` / `submitResultTx` / `challengeTx` / `selectCommitteeTx` / `voteTx` / `settleDisputeTx` / `resolveByAdminTx` / `finalizeTx` / `joinPoolTx` / `leavePoolTx` / `setUpHouseTx` / `fundHouseTx` | transactions.ts | deployment + args → unsigned `Transaction` | scripts, operator, frontend | ✅ |
| `fetchRound` / `parseRound` / `fetchSubmission` / `parseSubmission` / `fetchDispute` / `parseDispute` / `decidedHash` / `fetchHouseTreasury` / `parseHouseTreasury` / `fetchPoolMembers` / `parsePoolMembers` / `RoundStatus` | objects.ts | object id → `RoundView` / `SubmissionView` / `DisputeView`; House → treasury (for the page's bet limit) and pool members (BCS) | operator, arbiter, verifier, frontend | ✅ |
| event layouts + `eventType` | events.ts | BCS event schemas (round, verification, committee), `0xpkg::module::Name` | scripts, operator, frontend | ✅ |
| `toOnchainOutcomes` / `fromOnchainOutcomes` | outcomes.ts | `-1` ↔ `0xFFFF` | transactions, objects | ✅ |
| `signAndExecute` / `readEvent` | execute.ts | keypair + tx → executed tx (throws on abort, waits for indexing); decode one event | scripts, operator | ✅ |
| `findFinalized` / `findResolved` / `findPayoutCapped` | events.ts | round object id → its `Finalized` event (payout) / `Resolved` event (verdict, bond award) / `PayoutCapped` event (house couldn't cover the win), or `null` (ascending scan) | scripts, frontend | ✅ |
| `findCommitteeVotes` | events.ts | round object id → its committee + votes (`DisputeView`) from `CommitteeSelected` + `Voted` events, or `null`; for settled rounds, whose `Dispute` object is gone | OnchainPanel (final) | ✅ |
| `fetchActivity` / `mergeActivity` / `parseRoundEvent` / `parseActivityEvent` / `ROUND_ENTRY_FUNCTIONS` | activity.ts | package id (+ cursor) → its successful round transactions (digest, checkpoint, time, sender, decoded round events and `VerifierSlashed`), one paged scan per entry function, merged by checkpoint, + the next cursor | Activity view | ✅ |
| `findRoundByNumber` / `fetchRoundHistory` | events.ts | round number → its `RoundCreated`; round object id → `RoundHistory` (submitted, challenged, committee, votes, resolved, finalized, refunded) from its events | Verify page | ✅ |

### `scripts/` (testnet tooling)

| Function | File | Does | Status |
|---|---|---|---|
| `main` | src/deploy.ts | `npm run deploy:testnet`: `deploy`, saves `chain/src/deployments/<PACHINKO_DEPLOYMENT>.json` | ✅ |
| `main` / `checkResult` | src/bet.ts | `npm run bet:testnet`: player side only (create round, follow status); at SUBMITTED replays the seed, compares hashes, challenges on a mismatch; prints verdict + payout; needs a running operator | ✅ |
| `main` | src/verifiersSetup.ts | `npm run verifiers:setup`: for each `VERIFIER_PRIVATE_KEYS` not in the pool, `fund` (stake + gas from the main key) → `joinPool` | ✅ |
| `deploy` / `createRound` / `challenge` / `fund` / `joinPool` | src/steps.ts | the steps the scripts sign: signs a `@pachinko/chain` transaction, prints the digest, decodes the event (`deploy` = publish + set physics version + create + fund house) | ✅ |
| `connect` / `execute` | src/sui.ts | gRPC client + signer; sign, print digest, fail on abort, wait for indexing | ✅ |
| `buildPackage` / `publishedPackageId` / `createdObjectId` / `readEvent` | src/sui.ts | compiled modules for publish; ids of created objects; decode BCS events | ✅ |
| `loadEnv` | src/env.ts | settings from `.env` (`SUI_PRIVATE_KEY` required) | ✅ |

---

## 6. Main data shapes

| Shape | Fields | Defined in |
|---|---|---|
| `MachineConfig` | version, board, wallThickness, gravity, ball, pin, pinGrid, pocketDepth, dividerThickness, pockets, launcher, timing | physics/src/config.ts |
| `Box` | x, y, halfWidth, halfHeight (centre + half sizes, like Rapier cuboids) | physics/src/geometry.ts |
| `Launch` | ballId, tick, x, y, vx, vy | physics/src/seed.ts |
| `RoundResult` | outcomes (pocket id per ball, -1 = never landed), landedAtTick, endTick, resultHash, frames | physics/src/runRound.ts |
| `Frame` | tick, balls: {id, x, y}[] (balls still on the board) | physics/src/runRound.ts |

Coordinates everywhere: centimetres, origin top-left, **y down**.
