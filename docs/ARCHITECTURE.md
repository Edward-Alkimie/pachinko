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
DEFAULT_CONFIG ──┬─▶ buildPins(config)      ─▶ pin centres ─┐
(config.ts)      ├─▶ buildWalls(config)     ─▶ wall boxes  ─┤
                 ├─▶ buildDividers(config)  ─▶ divider boxes┼─▶ drawBoard(ctx, config, scale, labels)
                 └─▶ pocketCentres(config)  ─▶ label points ┘        (frontend/src/game)
deployment House multipliers ─▶ payTableFor ─▶ pocketTiers / formatMultiplier ─▶ labels (小/中/大, ×n)
                                                                          │
App.tsx ─▶ <PachinkoCanvas config payTable> ─▶ size/DPR ─▶ drawBoard once into an offscreen layer
```

Look only: the board is the same geometry the physics uses; colours in `game/theme.ts`.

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
                ├─ build Rapier world from buildWalls / buildDividers / buildPins
                ├─ every tick: add balls whose launch.tick == tick, world.step()
                ├─ ball below pocket line → outcome = pocket id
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
          landedBetween(previous tick, tick) → playLanding chimes; endTick → playFanfare   (game/sound.ts)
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
Same check offline: `npm run replay -- <seed> [roundId] [--physics v2]` prints the outcomes and hash (with that version's engine, `replayRound`).

---

## 4b. Flow F: deploy, and the contract calls of one round ✅

```
caller (deploy.ts once; then Flow G)          contracts/pachinko (Move)         events read
────────────────────────────────────          ─────────────────────────         ───────────
deploy:testnet → chain/src/deployments/<PACHINKO_DEPLOYMENT>.json
  publish (tx.publish)               ──────▶ init: AdminCap, shared Game
  setUpHouse                         ──────▶ issue_operator_cap, scoring::new_rules + create_house; fund_house
a round (player + operator, Flow G)
createRound(bet coin, Clock)         ──────▶ round::create_round      → BET_LOCKED    RoundCreated (round_id, config_version)
takeRound(bond)  (operator)          ──────▶ verification::take_round(Random, Clock) → SEEDED RoundTaken, SeedDrawn (seed, submit_deadline_ms)
runRoundV2(seed, round_id)  (physics/, off-chain)
submitResult(balls, hash)            ──────▶ verification::submit_result → SUBMITTED  ResultSubmitted (balls, deadline_ms)
                                              └─ every record valid (scoring::parse_balls); result_hash = sha2_256(RESULT-V2 bytes) must match
wait until deadline_ms
finalize                             ──────▶ verification::finalize → pay_out (scoring::total_bps) → FINALIZED   Finalized (payout)
```

Dispute path (Move tests; live in Flow G with `OPERATOR_CHEAT`): `challenge` before `deadline_ms` → CHALLENGED →
`resolve_by_admin(correct balls)` → loser's bond to winner → FINALIZED. Details: `docs/CONTRACTS.md`.

## 4c. Flow G: connected round ✅ (browser wallet → operator → payout)

```
player (OnchainPanel or bet:testnet)            Sui testnet                     physics-service operator (npm run operator)
createRoundTx → sign ──────────────────────▶ create_round → BET_LOCKED ─────▶ tick: listEvents(RoundCreated) → new round
                                                                               nextAction(fetchRound) = take → takeRoundTx (bond)
fetchRound every 2 s: status / seed  ◀─────── SEEDED ◀─────────────────────────  nextAction = submit → runRoundV2(seed) → submitResultTx
replay hash vs fetchSubmission hash           SUBMITTED (window) ◀──────────── nextAction = wait until deadline + 3 s
  └─ challengeTx (player decides) ─────────▶ CHALLENGED ─────────────────────▶ committee votes; after the vote deadline: arbiter fallback → resolveByAdminTx
findFinalized + findResolved → net  ◀──────── FINALIZED ◀───────────────────── nextAction = finalize → finalizeTx
```

In the browser, `useOnchainRound` passes the seed to App's `playOnchain`: the round plays on Lantern Falls to watch
(a 100-ball round takes ~3.5 min, longer than the challenge window), and the page's checker (a Web Worker,
`replayRound`) returns its hash in a few seconds. `stageOf` holds every chain result back until that check is done.
Then the panel compares the replay hash with the submitted one (`replayCheck`) and shows **Challenge** while the
window is open. Once the round is final, `settledCheck` turns that check into what paid out
(overturned / upheld after a challenge; unchallenged / paid without one), so a resolved mismatch no longer shows as an open ✗.
The panel words it as "this page's replay" and shows the `npm run replay` command (`ReplayCommand`) for a check that
doesn't trust the page. `ResultHashes` prints both hashes: the operator's as soon as it is submitted (a hash reveals
nothing while the balls fall), the replay's when they land. The wallet signs the bet and, if the player chooses, the challenge.

The operator keeps no state of its own: it reads each round's status before every step, so a restart
picks up where it stopped. Challenged rounds are left to the committee (and the arbiter fallback).

**Committee** (`npm run verifier`, keys in `VERIFIER_PRIVATE_KEYS`): `listEvents(Challenged)` → no committee yet →
`selectCommitteeTx` (draws 3 with `sui::random`) → each drawn key: `runRoundV2(seed)` → `voteTx(balls)`; the
second matching vote settles the round on-chain (`Resolved.by_committee = true`). That transaction removes the
`Dispute` object, so the browser reads the final votes back with `findCommitteeVotes` and keeps them on screen.

**Arbiter** (fallback; same process, when the key also holds the `AdminCap`): `listEvents(Challenged)` → wait
for the dispute's vote deadline (+ 3 s) → round still CHALLENGED (the committee did not decide) → `runRoundV2(seed)`
→ `resolveByAdminTx(true balls)`. The contract compares hashes, gives both bonds to the honest side and pays
the player from the true records. Operator and arbiter take turns in one
loop, one transaction at a time, so they never compete for the key's gas coin.

---

## 4d. Flow H: Lantern Falls machine v2 (Godot → layout) 🚧 (phase 0 ✅)

The v2 machine is designed in Godot (`godot/lantern-falls-v3`) and exported once to plain
numbers; physics v2 (phase 1) and the three.js view (phase 3) both build from that file.

```
 godot/lantern-falls-v3/
   main.tscn  (nodes, transforms, collision shapes, saved settings)
   main.gd    (@export defaults, BALL_R, POCKET_NAMES, HOARD)
   project.godot (tick rate, gravity, damping)
        │  npm run export:layout   (scripts/src/godot)
        │  parseScene → globalTransforms → sliceShape (cut at z = 0) + readSettings
        ▼
 physics/src/layouts/lanternFalls.ts   LANTERN_FALLS: MachineLayout   (generated, no Math.sin at runtime)
   fixed parts · gear · windmills · golem arms · sensors · pockets · launch point · settings
        │  validateLayout → []        godot.test.ts: export is current (source sha256)
        │  + extractScene → frontend/src/lantern/scene.generated.ts  LANTERN_SCENE (505 meshes, lights, labels)
        ▼
 LANTERN_FALLS_CONFIG (v2/configV2.ts: timing, main.gd rule constants, tick schedules)
        │
        ▼  runRoundV2(seed, roundId, config)                                  ✅ step 1
   per tick: launch (≤ 12 in play) → gear / windmills / golem arms → breath, updraft, unstick
             → world.step() → rune, sky jump, portal, pocket → afterLanding (storm)
   randomness: ballStream (one HMAC stream per ball)
        ▼
 RoundResultV2 { balls: BallRecord[], landingOrder, resultHash (RESULT-V2), frames, losses }
        │                                   npm run stats:v2 -w scripts → pocket shares, losses, round length
        ▼
        ▼  scoreRound(result, payRulesFor(config))                            ✅ step 2
 RoundScore { per-ball base / bonus / pattern bps, patterns, storms, jackpots } → payoutFor(bet, …)
        ▼
 frontend Play tab (step 3) ✅: LanternFalls → useLanternFalls (arcade: createArcade on createMachineV2 + createScorer;
   "Watch a round": createRoundRunnerV2) → read() → LanternFallsView (buildMachineScene(LANTERN_SCENE) + lookAt) + LanternHud
        ▼
 ⏳ contract + service + on-chain play on v2 (step 4)
```

---

## 5. Function index

### `physics/` (shared)

| Function | File | Input → Output | Used by | Status |
|---|---|---|---|---|
| `DEFAULT_CONFIG` | config.ts | — → `MachineConfig` (frozen) | everything | ✅ |
| `validateConfig` | config.ts | config → `string[]` problems | tests, (later) startup | ✅ |
| `buildPins` | config.ts | config → `Vec2[]` pin centres | drawBoard, runRound | ✅ |
| `ballsPerSecond` | config.ts | config → number | App, tests | ✅ |
| `buildWalls` | geometry.ts | config → `Box[]` (L, R, top, bottom) | drawBoard, runRound | ✅ |
| `buildDividers` | geometry.ts | config → `Box[]` | drawBoard, runRound | ✅ |
| `pocketCentres` | geometry.ts | config → `{id,x,y}[]` | drawBoard | ✅ |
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
| `LANTERN_FALLS` | layouts/lanternFalls.ts | — → `MachineLayout` (generated from Godot by `npm run export:layout`) | (next) physics v2, three.js view | ✅ |
| `validateLayout` | layout.ts | layout → `string[]` problems | exporter, tests | ✅ |
| `physicsReady` | runRound.ts | — → `initPhysics()` was called | runRoundV2 | ✅ |
| `createMachineV2` | v2/runRoundV2.ts | config → `MachineV2`: `launch(ballId, stream)` (≤ maxInPlay), `step()` → `StepEvents` (landed, lost, bonuses), `snapshot()` → `FrameV2`, `end()`, `free()` | runRoundV2, (next) arcade | ✅ |
| `createRoundRunnerV2` | v2/runRoundV2.ts | (seed, roundId, config) → `RoundRunnerV2`: the seeded launch schedule one tick at a time (`step`, `snapshot`, `done`, `result()`) | runRoundV2, (next) frontend "Watch a round" | ✅ |
| `runRoundV2` | v2/runRoundV2.ts | (seed, roundId, `MachineConfigV2`, {recordEvery}) → `RoundResultV2` (per-ball `BallRecord`s, landing order, hash, `FrameV2`s with gear / windmill / arm angles + storm, `losses` diagnostics) | (next) frontend 3D view, service, stats:v2 | ✅ |
| `circleOverlaps` | v2/runRoundV2.ts | (x, y, r, shape) → overlap (circle or axis-aligned box) | runRoundV2 sensors | ✅ |
| `LANTERN_FALLS_CONFIG` / `validateConfigV2` / `scheduleOn` | v2/configV2.ts | layout + timing + main.gd rule constants (`pachinko-v0.2.0`); checks; tick schedule on/off | runRoundV2, stats:v2 | ✅ |
| `ballStream` / `encodeStreamMessage` / `EVENT_BALL_STREAM` / `UNITS_PER_BLOCK` | v2/stream.ts | (seed, round, ball) → per-ball unit stream (HMAC blocks of 8 units) | runRoundV2 | ✅ |
| `encodeRoundResultV2` / `hashRoundResultV2` / `FLAG_BLESSED` / `FLAG_JUMPED` / `NEVER_LANDED` | v2/hashV2.ts | {version, seed, roundId, balls} → bytes / SHA-256 hex | runRoundV2, (later) contract v2 | ✅ |
| `createScorer` | v2/score.ts | PayRules → `Scorer`: `land(ballId, record)` → that ball's `BallScore` + patterns; running state, total, storms, jackpots | scoreRound, (next) arcade | ✅ |
| `scoreRound` / `payRulesFor` / `payoutFor` / `BPS` / `JACKPOT_X_PROVISIONAL` | v2/score.ts | (RoundResultV2, PayRules) → `RoundScore` (per-ball base / bonus / pattern bps in landing order, patterns hit, storms, jackpots); Godot settings → integer bps rules (jackpot fixed or pool); bet × Σ bps / (balls × 10 000) rounded down | stats:v2, (next) 3D HUD, contract v2 | ✅ |
| `engineFor` / `replayRound` | replay.ts | physics version → engine (`v1` / `v2` / null); (seed, roundId, version) → `Replay` with that version's engine (hash, end tick, one `ReplayBall` per ball, v2 `ReplayScore`); unknown version throws. Released versions are never edited: new physics = new version + engine + golden round | Verify (frontend), replay CLI, /verify | ✅ |
| `diffBalls` | replay.ts | (replay pockets, claimed pockets) → `BallDiff[]`: each ball that differs, missing / extra balls included | Verify per-ball differences | ✅ |
| `diffRecords` | replay.ts | (replay balls, claimed v2 `BallRecord`s) → `RecordDiff[]`: each ball where pocket, bonus, flags or landing tick differs (a lost ball matches whatever its tick encoding), missing balls included | Verify per-ball differences (on-chain v2 rounds) | ✅ |
| `selfTest` / `GOLDEN_ROUNDS` | replay.ts | re-runs one golden round per version → ok / expected / got / ms: does this machine (browser) compute what every other one does | Verify "Check this browser's physics", physics tests | ✅ |
| `afterLanding` / `CALM` | v2/storm.ts | (storm state, pocket, rules) → next state (lanterns, storm, landings left) | runRoundV2, (next) scoreRound | ✅ |

### `frontend/`

| Function / component | File | Does | Status |
|---|---|---|---|
| `LanternFalls` | lantern/LanternFalls.tsx | **Play tab**: the Lantern Falls machine (3D view, loaded lazily) + `LanternHud` + `LanternBanner`, driven by `useLanternFalls`; kept mounted on the Verify tab but paused; `watch` (`WatchRequest`, new key = start) plays a given v2 round, `onRoundEnd` reports its hash (or null if left) with the key as tag | ✅ |
| `useLanternFalls` | lantern/useLanternFalls.ts | real-time loop (120 Hz, ×4 in test mode / fast-forward, ≤ 48 ticks per frame): arcade (`createArcade`) or "Watch a 100-ball round" (`createRoundRunnerV2` + `createScorer`, random seed or `watchSeed(seed, round, tag)`, provisional on-chain pay table; `onRoundEnd` → `RoundEnd`); Godot keys (Space, ↑/↓, R, T, H) while active; sounds; `read()` → latest `FrameV2` + lanterns for the view; panel refresh on change or every 100 ms | ✅ |
| `createArcade` / `winCredits` / `ARCADE_RULES` | lantern/arcade.ts | Godot economy on physics v2: 200 credits, bet 1–10 per marble, ≤ 12 in play, jackpot pool 500 + ceil(10 % of each bet), auto-fire every 66 ticks, test mode (free), calm / storm / patterns via the scorer (pool jackpot), Godot's banners and messages; `step()` → landings with credits won | ✅ |
| `LanternFallsView` (default) | lantern/LanternFallsView.tsx | three.js renderer: `buildMachineScene(LANTERN_SCENE)`, ACES tone mapping, bloom (UnrealBloomPass), orbit camera (C resets), marbles (instanced, gold calm / teal storm) + trails, rain + storm light; per frame applies the physics frame (gear / windmill / arm angles) and `lookAt` (dragon jaw, fire, head sway; updraft, orb; rune and portal spin; pocket floors and labels OUT / values; lanterns; sky, ambient, lightning); honours reduced motion | ✅ |
| `buildMachineScene` / `geometryFor` / `materialFor` / `toMatrix4` / `LIGHTING` | lantern/buildScene.ts | Godot export → three.js node tree (`byPath`, particle emitters, Label3D text planes); Godot torus / prism converted; one material per mesh; Godot light energy × `LIGHTING` (tuned by eye) | ✅ |
| `lookAt` / `lightningAt` / `MARBLE_COLORS` / `STORM_SKY` / `CAMERA` | lantern/look.ts | (tick, storm, lanterns) → what the machine shows (main.gd `_process`, `update_pockets`), on the physics' own tick schedules; lightning deterministic per tick | ✅ |
| `createEmitter` | lantern/particles.ts | CPU particle emitter like Godot's GPUParticles3D (amount, lifetime, cone spread, velocity, box) for fire, updraft, sparkles, rain, trails | ✅ |
| `LanternHud` / `LanternBanner` | lantern/LanternHud.tsx | the Godot panel (credits, bet, jackpot, tower lanterns, calm / storm, rune row, messages, landing stats; minimizable) with buttons for every key; round panel for "Watch a round" (launched / landed, storms, patterns, win × bet, result hash) | ✅ |
| `App` | App.tsx | Play / Verify views (both stay mounted; `#verify/<round>` opens Verify). Play: **LanternFalls** on top, then AuthPanel, OnchainPanel. The v1 board shows only in Verify or while an on-chain round plays. Verify: VerifyPanel + "Advanced: replay any seed" (`ReplayAnySeed`, `PhysicsSelfTest`, on both tabs). `watchRound(seed, round, version)` picks the machine by `engineFor`: v1 → the board (useRound), v2 → Lantern Falls (`WatchRequest`; the machine also shows in Verify while it plays one). Board caption (simulated here from the seed; the operator must report it); Board result under both; passes {result, tick} and the deployment's pay table to the board, derives the tally; collects operator claims from the panels (`reportClaim`, keyed by seed + round) for the Board result | ✅ |
| `PachinkoCanvas` | game/PachinkoCanvas.tsx | **v1 board, shown only in Verify or while an on-chain round plays (until plan step 4b)**: canvas (DPR), static board cached offscreen, then per frame glow, trails, balls, sparks, score displays; landing chimes + end fanfare; sound on/off switch; honours `prefers-reduced-motion` | ✅ |
| `drawBoard` / `boardPixelSize` | game/drawBoard.ts | paints the static board: red lacquer frame, ivory face with wave pattern, brass pins, tier-coloured pockets labelled 小/中/大 + multiplier | ✅ |
| `drawBalls` | game/drawBoard.ts | paints the balls of one frame on top (chrome shading) | ✅ |
| `payTableFor` / `pocketTiers` / `tierOf` / `formatMultiplier` | game/payTable.ts | deployment House multipliers → per-pocket tier and label (display only; the contract pays) | ✅ |
| `landingEvents` / `pocketGlow` / `particlesFor` / `trailFor` / `landedBetween` / `liveScore` | game/effects.ts | pure effect state from {result, tick}: recent landings, glow, deterministic sparks, trails, balls landed + winnings (contract payout rule) | ✅ |
| `drawPocketGlow` / `drawTrails` / `drawParticles` / `drawScoreDisplays` | game/drawEffects.ts | paints the effects and the 玉 / 勝 displays | ✅ |
| `playLanding` / `playFanfare` / `playMarble` / `playPattern` / `playStorm` / `setMuted` | game/sound.ts | Web Audio plucks on a major pentatonic scale (v1 board landings; Lantern Falls landings, patterns), a storm rumble, fanfares; unlocked on first pointer press; mute remembered in localStorage | ✅ |
| `tickAt` / `frameIndexAt` / `tallyAt` / `countOutcomes` | game/playback.ts | real time → tick → frame to show; pocket counts so far; final counts per pocket + never landed (operator's claim) | ✅ |
| `useRound` | hooks/useRound.ts | start(seed, roundId): runRound, then rAF playback; status idle → simulating → playing → done / error; resolves with the `RoundResult` when playback ends (null if cut short) | ✅ |
| `ResultPanel` | components/ResultPanel.tsx | **Board result**: status, landed count, tally bars, never-landed row, round, seed and board hash (Copy); once the balls are down, the operator's claimed counts in an Operator column (differences red, summary line) | ✅ |
| `SeedInput` | components/SeedInput.tsx | replay form: seed, round, **Physics** (Lantern Falls v2 / Classic board v1); validates with `checkSeed` / `checkRoundId` (lib/validation.ts) | ✅ |
| `BOARD_COLORS` | game/theme.ts | colours | ✅ |
| `API_URL` | services/api.ts | backend base URL: `<base>api` (Vite proxy) unless `VITE_API_URL` | ✅ |
| `fetchMe` / `login` / `register` / `logout` | services/auth.ts | accounts API calls; CSRF header; `ApiError` | ✅ |
| `readCookie` / `ApiError` | services/auth.ts | cookie lookup; failed request (status 0 = unreachable) | ✅ |
| `useAuth` | hooks/useAuth.ts | sign-in state: loading → anonymous / authenticated; login, register, logout, clearError | ✅ |
| `AuthPanel` | components/AuthPanel.tsx | login/register form (two modes) or "Signed in as …" + Log out | ✅ |
| `OnchainPanel` | components/OnchainPanel.tsx | on-chain play: wallet, **Play on-chain (0.01 SUI)**, `RoundSteps`, status by `stageOf`, the check worded against the board (`settledCheck`), `ResultHashes`, `ReplayCommand`, **Challenge** with a seconds-left countdown, the committee and its votes, **refund my bet** after a missed submit deadline, round / bet / challenge / refund links, verdict, "Your wallet this round" net table; passes the operator's outcomes to App (`onClaim`); off with a reason when no deployment is set | ✅ |
| `RoundSteps` / `roundSteps` | components/RoundSteps.tsx, onchain/roundSteps.ts | stage → Bet · Seed · Balls · Operator · Window/Committee · Paid (or Refunded), each done / current / todo | ✅ |
| `ResultHashes` | components/ResultHashes.tsx | OnchainPanel: Board hash (once the balls land), Operator submitted (as soon as it is on-chain) and Paid on (once final), the last two marked ✓/✗ against the board | ✅ |
| `CopyValue` / `ReplayCommand` | components/CopyValue.tsx | long value shown shortened (full on hover) + Copy of the full value; the copyable `npm run replay -- <seed> <round> [--physics <version>]` line (Verify page, OnchainPanel) | ✅ |
| `Checker` / `defaultChecker` / `createChecker` / `inlineChecker` / `handleRequest` | replay/checker.ts, replay/replay.worker.ts | the page's physics check off the main thread: one module Web Worker answers `replay(seed, round, version)` (`replayRound`) and `selfTest()`, replies matched by id; a crashed worker fails its pending requests and is replaced; inline where Workers don't exist (tests) | ✅ |
| `ReplayAnySeed` | components/ReplayAnySeed.tsx | "replay any seed": SeedInput → `onWatch` (board or Lantern Falls by version) + the checked result at once (hash, landed, v2 win / storms / patterns) | ✅ |
| `PhysicsSelfTest` | components/PhysicsSelfTest.tsx | **Check this browser's physics**: `selfTest()` in the worker → ✓/✗ per version (golden rounds); a mismatch says not to trust this browser's checks | ✅ |
| `WalletPanel` | components/WalletPanel.tsx | "Connect <wallet>" per Sui wallet (dApp Kit `useWallets`), or address (explorer link) + Copy + Disconnect | ✅ |
| `useOnchainRound` / `phaseFor` | hooks/useOnchainRound.ts | play(): wallet signs `createRoundTx` → poll `fetchRound` (failed reads retried; keeps `submitDeadlineMs`) → `onSeed` once the seed is on-chain (replay playing → done / interrupted) → `fetchSubmission` (deadline, hash) → `fetchDispute` while challenged → `findFinalized` + `findResolved` (payout, verdict), and `findCommitteeVotes` if it was challenged (the settled votes stay shown); `challenge()` / `refund()` sign `challengeTx` / `refundUnsubmittedTx`; `replayAgain()`; phases idle → signing → waitingSeed → waitingResult → verifying → challenged → final / refunded / error | ✅ |
| `stageOf` / `replayCheck` / `canRefund` / `committeeVotes` | hooks/useOnchainRound.ts | (pure) what the panel shows: `playing` while the board animates, else the chain phase; replay vs submitted → match / mismatch / unavailable; refund allowed (seeded, past the submit deadline); each drawn verifier's vote vs the replay → waiting / agrees / disagrees | ✅ |
| `settlement` | onchain/settlement.ts | (pure) finished round → the wallet's lines (bet, challenge bond, payout, bond award; or bet + refund) and net | ✅ |
| `VerifyPanel` | components/VerifyPanel.tsx | Verify page: round number → what the chain records (round / player / bet / seed, Operator submitted / Paid on hashes with **Copy**, challenger, committee votes, verdict, payout or refund). The check runs by itself: the page's checker re-runs the seed with the round's physics version in a Web Worker (seconds) → This page's check row, ✓/✗ marks, verdict, and **Balls**: each ball where the submitted result differs (`diffBalls`). Watching is optional: **Watch it on the board** (v1) / **on Lantern Falls** (v2); a watch that lands differently from the check is flagged. `ReplayCommand` (with `--physics` for v2) for a check that doesn't trust the page | ✅ |
| `useVerifyRound` | hooks/useVerifyRound.ts | verify(n): `findRoundByNumber` → `fetchRound` + `fetchRoundHistory` → check: `checker.replay(seed, round_id, configVersion)` → `Check` (none / checking / done {replay, diff, ms} / error); watchOnBoard(): `watchRound(seed, round_id, version)` (App) → `BoardWatch` (none → playing → done {hash} / interrupted); `ownWatchPlaying` | ✅ |
| `verdictOf` / `paidHash` / `parseRoute` / `routeHash` | onchain/verify.ts | (pure) round status + history + replay → verified / caught / upheld / unchallenged (wrong result, nobody challenged) / paidMismatch (wrong even after a challenge) / refunded / inProgress; the `#verify/<round>` route | ✅ |
| `ONCHAIN` / `selectDeployment` | onchain/deployment.ts | `VITE_PACHINKO_DEPLOYMENT` → that `chain/src/deployments/*.json` (Vite glob), or off + reason | ✅ |
| `getDAppKit` | onchain/dappKit.ts | dApp Kit instance for testnet (gRPC client, Slush web wallet), created on first use | ✅ |

### `physics-service/`

| Function | File | Does | Status |
|---|---|---|---|
| `createApp` | src/app.ts | HTTP: `GET /health`, `POST /verify` (v1 `outcomes`, or Lantern Falls `balls` when configVersion is `pachinko-v0.2.0`; 400 / 409 / 413 checks, 16 KiB body limit) | ✅ |
| `parseVerifyV2Request` / `verifyRoundV2` | src/verifyV2.ts | Lantern Falls body (seed, roundId, 100 ball records, every field checked) → `runRoundV2` on the server → `{ ok, mismatches: [{ballId, client, server}], serverBalls, resultHash }` | ✅ |
| `parseVerifyRequest` | src/verify.ts | untrusted body → `VerifyRequest` (seed, roundId, configVersion, 100 outcomes) or error | ✅ |
| `verifyRound` | src/verify.ts | re-run `runRound` on the server → `{ ok, mismatches, serverOutcomes, resultHash }` | ✅ |
| `compareOutcomes` | src/verify.ts | (server, client) → balls that differ `{ballId, client, server}` | ✅ |
| `parseSeedHex` / `parseRoundId` | src/parse.ts | shared input checks (seed hex, u64 round id) → `Parsed<T>` | ✅ |
| `parseReplayArgs` / `replayReport` | src/replay.ts | replay CLI: args (`--physics <version / v1 / v2>`, default the on-chain v1) → report with that version's engine (`replayRound`): end tick, hash, pocket tally, outcomes; v2 adds lost balls, win × bet, storms, patterns, jackpots | ✅ |
| replay CLI | src/cli.ts | `npm run replay -- <seed> [roundId] [--physics <version / v1 / v2>]` | ✅ |
| `PORT` | src/config.ts | port from `PHYSICS_SERVICE_PORT` (validated) | ✅ |
| `nextAction` | src/operator/nextAction.ts | on-chain `RoundView` (+ deadline) → `drawSeed` / `submit` / `wait` / `finalize` / `drop` (pure) | ✅ |
| `arbiterAction` | src/operator/nextAction.ts | on-chain `RoundView` + vote deadline → `wait` (until deadline + 3 s) / `resolve` (still CHALLENGED, same physics version) / `drop` (pure) | ✅ |
| `createRoundFeed` → `next` | src/operator/roundFeed.ts | object ids of rounds in new events of one type (oldest-first cursor) | ✅ |
| `createOperator` → `tick` | src/operator/operator.ts | poll `RoundCreated` events, advance each round one tx at a time, retry failures after 30 s | ✅ |
| `createArbiter` → `tick` | src/operator/arbiter.ts | poll `Challenged` events; after the vote deadline, re-run any round still CHALLENGED and `resolve_by_admin` with the true ball records; retry failures after 30 s | ✅ |
| `parseCheat` / `forgeBalls` | src/operator/cheat.ts | demo only: `OPERATOR_CHEAT=shortchange` → every ball reported as lost (valid records that pay nothing); the operator submits them with a matching hash | ✅ |
| operator CLI | src/operator/main.ts | `npm run operator`: checks the key owns the `OperatorCap` (and runs the fallback arbiter if it also owns the `AdminCap`), polls every 2 s (Flow G) | ✅ |
| `verifierAction` | src/verifier/nextVote.ts | on-chain `RoundView` + `DisputeView` + own address → `select` (no committee yet) / `vote` (drawn, not voted) / `done` (pure) | ✅ |
| `createVerifier` → `tick` | src/verifier/verifier.ts | poll `Challenged` events; draw the committee once; every drawn key re-runs the round and votes; retry failures after 30 s | ✅ |
| verifier CLI | src/verifier/main.ts | `npm run verifier`: keys from `VERIFIER_PRIVATE_KEYS`, reports which are in the pool, polls every 2 s | ✅ |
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
| `take_round` | verification | operator, non-public `entry`: locks the operator bond (`Take`), then 32 bytes from `sui::random` (→ SEEDED), sets `submit_deadline_ms`; emits `RoundTaken`, `SeedDrawn` | Kevin | ✅ |
| `reclaim_untaken` | round | nobody took the round by `created_ms + take_window_ms`: bet back to the player (BET_LOCKED → REFUNDED) | Kevin | ✅ |
| `refund_unsubmitted` | verification | taken, no result by `submit_deadline_ms`: bet + 90 % of the operator bond to the player, 10 % to the sender (SEEDED → REFUNDED); emits `Refunded`, `BondForfeited` (H1 fix) | Kevin | ✅ |
| `set_config_version` / `set_submit_window` | round | admin: physics version / submit window for new rounds | Kevin | ✅ |
| `mark_submitted` / `mark_challenged` / `finalize_unchallenged` / `finalize_disputed` | round | `public(package)` status transitions used by `verification` | Kevin | ✅ |
| `issue_operator_cap` / `create_house` / `fund_house` / `withdraw_house` | verification | admin setup: operator, Lantern Falls pay table (`scoring::PayRules`), bonds, window, treasury | Kiana | ✅ |
| `submit_result` | verification | the taker posts the 7-byte ball records + hash (records checked by `scoring::parse_balls`, hash by `result_hash`), starts window (→ SUBMITTED) | Kiana | ✅ |
| `challenge` | verification | anyone locks a bond before `deadline_ms` (→ CHALLENGED), opens the `Dispute` | Kiana | ✅ |
| `join_pool` / `leave_pool` | verification → committee | verifiers stake into / leave the `House` pool | Kiana | ✅ |
| `select_committee` (entry, `Random`) | verification → `committee::draw` | draws 3 verifiers (not operator, challenger, player), separate tx after the challenge | Kiana | ✅ |
| `vote` | verification → `committee::record_vote` | drawn verifier posts ball records; the 2nd matching hash settles via `resolve` | Kiana | ✅ |
| `finalize` | verification | after the window: `pay_out`, operator bond back (→ FINALIZED) | Kiana | ✅ |
| `resolve_by_admin` | verification | fallback after the vote deadline: admin posts the correct ball records → `resolve` | Kiana | ✅ |
| `resolve` → `committee::settle` | verification, committee | hash compare decides; bonds (committee: winner + half the loser's; fallback: winner takes both); rewards and slashes the drawn verifiers; `pay_out` (→ FINALIZED) | Kiana | ✅ |
| `pay_out` | verification → `scoring::total_bps` | bet × total bps / (balls × 10 000), paid from the treasury | Kiana | ✅ |
| `result_hash` | verification | RESULT-V2 bytes (SPEC §8.4) → `sha2_256` (same as `hashRoundResultV2`) | Kiana | ✅ |
| `new_rules` / `parse_balls` / `landing_order` / `total_bps` | scoring | Lantern Falls pay table (checked); 7-byte records → `Ball`s (every field checked); landed balls by (tick, ball id); SPEC §8.4 scoring (= `createScorer`: calm HOARD, storm pockets, blessed ×2, bonus, patterns, fixed jackpot, storm countdown) | Kevin | ✅ |
| `submitted_hash` / `treasury_value` / `pool` / `dispute` | verification | reads: stored result hash, house balance, verifier pool, open dispute | Kiana | ✅ |

### `chain/` (`@pachinko/chain`, shared Sui code)

| Function | File | Input → Output | Used by | Status |
|---|---|---|---|---|
| `parseDeployment` | deployment.ts | JSON → checked `Deployment` (ids + House settings) | everything | ✅ |
| `deploymentName` / `loadDeployment` / `saveDeployment` / `deploymentNames` | node.ts (`@pachinko/chain/node`) | `PACHINKO_DEPLOYMENT` → `deployments/<name>.json` (one per teammate) | scripts, operator | ✅ |
| `createRoundTx` / `takeRoundTx` / `refundUnsubmittedTx` / `reclaimUntakenTx` / `submitResultTx` / `challengeTx` / `selectCommitteeTx` / `voteTx` / `resolveByAdminTx` / `finalizeTx` / `joinPoolTx` / `leavePoolTx` / `setUpHouseTx` / `fundHouseTx` | transactions.ts | deployment + args → unsigned `Transaction` | scripts, operator, frontend | ✅ |
| `fetchRound` / `parseRound` / `fetchSubmission` / `parseSubmission` / `fetchDispute` / `parseDispute` / `fetchPoolMembers` / `parsePoolMembers` / `RoundStatus` | objects.ts | object id → `RoundView` / `SubmissionView` / `DisputeView`; House → pool members (BCS) | operator, arbiter, verifier, frontend | ✅ |
| event layouts + `eventType` | events.ts | BCS event schemas (round, verification, committee), `0xpkg::module::Name` | scripts, operator, frontend | ✅ |
| `toOnchainBalls` / `fromOnchainBalls` / `BYTES_PER_BALL` | balls.ts | physics `BallRecord`s ↔ the 7-byte records the contract takes and stores (the RESULT-V2 bytes) | transactions, objects, operator, Verify | ✅ |
| `payRulesOf` / `payRulesSettings` | deployment.ts | deployment `house.rules` (decimal strings) ↔ physics `PayRules` numbers | deploy script, frontend | ✅ |
| `signAndExecute` / `readEvent` | execute.ts | keypair + tx → executed tx (throws on abort, waits for indexing); decode one event | scripts, operator | ✅ |
| `findFinalized` / `findResolved` | events.ts | round object id → its `Finalized` event (payout) / `Resolved` event (verdict, bond award), or `null` (ascending scan) | scripts, frontend | ✅ |
| `findCommitteeVotes` | events.ts | round object id → its committee + votes (`DisputeView`) from `CommitteeSelected` + `Voted` events, or `null`; for settled rounds, whose `Dispute` object is gone | OnchainPanel (final) | ✅ |
| `findRoundByNumber` / `fetchRoundHistory` | events.ts | round number → its `RoundCreated`; round object id → `RoundHistory` (submitted, challenged, committee, votes, resolved, finalized, refunded) from its events | Verify page | ✅ |

### `scripts/` (testnet tooling)

| Function | File | Does | Status |
|---|---|---|---|
| `main` | src/deploy.ts | `npm run deploy:testnet`: `deploy`, saves `chain/src/deployments/<PACHINKO_DEPLOYMENT>.json` | ✅ |
| `main` / `checkResult` | src/bet.ts | `npm run bet:testnet`: player side only (create round, follow status); at SUBMITTED replays the seed, compares hashes, challenges on a mismatch; prints verdict + payout; needs a running operator | ✅ |
| `main` | src/verifiersSetup.ts | `npm run verifiers:setup`: for each `VERIFIER_PRIVATE_KEYS` not in the pool, `fund` (stake + gas from the main key) → `joinPool` | ✅ |
| `deploy` / `createRound` / `challenge` / `fund` / `joinPool` | src/steps.ts | the steps the scripts sign: signs a `@pachinko/chain` transaction, prints the digest, decodes the event (`deploy` = publish + create + fund house) | ✅ |
| `connect` / `execute` | src/sui.ts | gRPC client + signer; sign, print digest, fail on abort, wait for indexing | ✅ |
| `buildPackage` / `publishedPackageId` / `createdObjectId` / `readEvent` | src/sui.ts | compiled modules for publish; ids of created objects; decode BCS events | ✅ |
| `loadEnv` | src/env.ts | settings from `.env` (`SUI_PRIVATE_KEY` required) | ✅ |
| `main` / `sourceHash` / `toSource` | src/godot/exportLayout.ts | `npm run export:layout [-- <dir>]`: Godot project → `physics/src/layouts/lanternFalls.ts` (validated; prints part counts and skipped bodies) | ✅ |
| `extractLayout` / `sliceShape` / `surfaceFor` / `readSettings` / `readProject` | src/godot/extractLayout.ts | scene + script + project text → `MachineLayout`: shapes cut through z = 0, surfaces per piece (main.gd `bounce_for`), settings (main.tscn overrides main.gd), Godot defaults | ✅ |
| `extractScene` / `geometryOf` / `materialOf` / `parseColor` | src/godot/extractScene.ts | `main.tscn` → `SceneExport` for the 3D view: the visual node tree under `Machine` (meshes with Godot primitives + materials, lights, labels, particles, camera; transforms relative to the parent), environment (background, ambient, glow); collision shapes dropped. Written to `frontend/src/lantern/scene.generated.ts` (`LANTERN_SCENE`, types in `sceneTypes.ts`) | ✅ |
| `parseScene` / `globalTransforms` / `compose` / `parseLiteral` | src/godot/tscn.ts | `.tscn` text → resources + node tree; world transforms | ✅ |
| `parseExports` / `parseConsts` | src/godot/gdscript.ts | GDScript → `@export` defaults / literal constants | ✅ |
| `main` / `runStats` / `summarise` / `statsSeed` | src/statsV2.ts | `npm run stats:v2 -- [--seeds N] [--balls N] [--max-ticks N] [--jackpot-x N] [--restitution …] [--friction …]`: runs v2 rounds on fixed seeds → pocket shares, losses by reason, round length, bonuses, and payouts via `scoreRound` (return to player, best / worst round, storms, patterns and jackpots per round) | ✅ |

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
