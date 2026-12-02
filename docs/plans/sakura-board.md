# Plan: the Sakura board as the real machine (`pachinko-v0.2.0`)

**Goal:** the game runs on the Sakura shrine board (sakura-pachinko/: dome walls, rails, hand-placed
pins, kicker bumpers, spinning pinwheels / taiko, push zones), simulated by `physics/` so the operator,
verifier, contract and Verify page all check it, instead of today's 48×64 pin grid (`pachinko-v0.1.0`).

**Decisions (2026-12-01, Kevin):**
- New machine version **`pachinko-v0.2.0`** with **everything that moves balls**: Sakura's dome walls
  and rails (polygons), its 52 pins, 2 kicker bumpers (restitution 1.3), 3 kinematic spinners (angle =
  ω·tick·dt, never accumulated), 2 push zones, and the anti-stuck nudge (deterministic: direction by
  tick + ball id). The 2 **bells are drawn and light up but are not part of the result or payout**.
- **Keep both boards.** `physics/` keeps v0.1.0 and adds v0.2.0; every consumer picks the machine by the
  round's recorded `config_version`, so rounds #1–#14 stay verifiable and challengeable.
- **The result format does not change** (SPEC §3): per-ball pocket (`-1` = never landed), the same
  SHA-256 result hash, so the contract, scoring and committee need no change. 7 pockets, 100 balls.
- **Seed derivation does not change** (SPEC §2, HMAC-SHA256): it now picks each ball's spawn point in
  Sakura's spawn range. Sakura's FNV seed and `traceHash` are not used.
- **Build on branch `feat/sakura-board`; switch only when proven.** The live game stays on v0.1.0 until
  the new board passes the determinism checks and a real testnet round; then the admin calls
  `round::set_config_version("pachinko-v0.2.0")` (no redeploy). If it isn't ready for the Dec 6 demo,
  the demo runs on v0.1.0.

**Out of scope for every step:** changing the contracts, the seed derivation (SPEC §2), the result
format or hash (SPEC §3), payouts or House multipliers; bells affecting results.

Reference: `sakura-pachinko/src/sim.ts` (the engine to port), `src/level.json` (geometry, 1 unit =
1 art pixel, y down), `scripts/check.ts` (40 seeds × 2 runs determinism + no stuck balls), `public/art/`.

## Step 1. Design the v0.2.0 machine model

Plan how `physics/` describes a general board next to the pin grid: a `MachineConfig` for v0.2.0 built
from Sakura's level data (polygon / circle colliders with materials, kickers, spinners with precomputed
arm colliders, zones, nudge rule, pocket x-ranges and exit line, spawn range, units and timing), a
`machineFor(version)` registry that keeps v0.1.0, how `runRound` steps the world in Sakura's order
(spawn → spinners → zones + nudge → step → pockets), and the v0.2.0 golden fixture for SPEC §1/§3.
Acceptance: a written design approved by Kevin; v0.1.0 behaviour and its golden hash provably unchanged.

## Step 2. Implement the v0.2.0 machine in physics/

Add the v0.2.0 config and engine path from the step-1 design, ported from Sakura's sim with our HMAC
spawn values and our result format.
Acceptance: the same seed + round gives identical outcomes on repeat runs; a 40-seed × 2-run check
finds no divergence and no stuck balls; the v0.1.0 golden hash is unchanged and a v0.2.0 golden fixture
is added to SPEC.md.

## Step 3. Choose the machine by round version everywhere

Change physics-service (operator, verifier / committee, `/verify`, `npm run replay`) and the frontend
(useRound, Verify page `canReplay`) to pick the machine with `machineFor(round.configVersion)` instead
of one fixed `DEFAULT_CONFIG`.
Acceptance: v0.1.0 rounds still replay, verify and settle as before; a v0.2.0 round replays to the same
hash in the browser, `npm run replay` and the verifier; existing tests pass.

## Step 4. Draw the Sakura board from its art

Change the board drawing for v0.2.0 rounds to Sakura's art (board.png at its pixel scale), the
pinwheel / taiko sprites rotated to the physics angle at each tick, the ball sprite, bell lamps that
light when a ball passes, and pocket labels; v0.1.0 rounds keep today's drawing.
Acceptance: a spinner's drawn angle equals its physics angle at that tick; pins and walls in the art
line up with the colliders (overlay test); v0.1.0 rounds draw as before.

## Step 5. Add an admin command to switch the live config version

Add `npm run config-version:testnet -- <version>` (scripts/) that calls `round::set_config_version`
with the AdminCap, and refuses a version `physics/` does not know.
Acceptance: dry-run prints the transaction; an unknown version is refused; the deployment's Game
object shows the new version after a real call.

## Step 6. Prove it on testnet, then switch

Restart the operator and verifiers on the new code, switch the game to v0.2.0, play several rounds
from the 打つ handle (including one challenged round), and verify them; check that rounds #1–#14
still verify on v0.1.0.
Acceptance: every v0.2.0 round settles and verifies; old rounds still verify; all suites green.

## Step 7. Update the docs

SPEC.md §1 / §3 (the v0.2.0 machine and golden fixture), ARCHITECTURE.md (machine registry, data
flow), CODEMAPS, README (switching versions).
