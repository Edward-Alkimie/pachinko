# Plan: the Sakura board as the real machine (`pachinko-v0.2.0`)

**Goal:** the game runs on the Sakura shrine board (sakura-pachinko/: dome walls, rails, hand-placed
pins, kicker bumpers, spinning pinwheels / taiko, push zones), simulated by `physics/` so the operator,
verifier, contract and Verify page all check it, instead of today's 48×64 pin grid (`pachinko-v0.1.0`).

**Decisions (2026-12-01, Kevin):**
- New machine version **`pachinko-v0.2.0`** with **everything that moves balls**: Sakura's dome walls
  and rails (polygons), its 52 pins, 2 kicker bumpers (restitution 1.3), 3 kinematic spinners (angle =
  ω·tick·dt, never accumulated), 2 push zones, and the anti-stuck nudge (deterministic: direction by
  tick + ball id). The 2 **bells are drawn and light up but are not part of the result or payout**.
- **Only the new machine (2026-12-02).** v0.2.0 *replaces* the v0.1.0 pin grid in `physics/`; the old board
  is removed. Consequence: rounds #1–#14 (v0.1.0) can no longer be replayed on the Verify page (their chain
  record still shows), and code + on-chain version switch together (the operator refuses other versions).
- **The result format does not change** (SPEC §3): per-ball pocket (`-1` = never landed), the same
  SHA-256 result hash, so the contract, scoring and committee need no change. 7 pockets, 100 balls.
- **Seed derivation does not change** (SPEC §2, HMAC-SHA256): it now picks each ball's spawn point in
  Sakura's spawn range. Sakura's FNV seed and `traceHash` are not used.
- **Build on branch `feat/sakura-board`; switch only when proven.** The live game stays on v0.1.0 until
  the new board passes the determinism checks; then, in one go: stop the operator, the admin calls
  `round::set_config_version("pachinko-v0.2.0")` (no redeploy), start the new operator and verifiers.
  If it isn't ready for the Dec 6 demo, the demo runs on `feat/sakura-skin` (v0.1.0).

**Out of scope for every step:** changing the contracts, the seed derivation (SPEC §2), the result
format or hash (SPEC §3), payouts or House multipliers; bells affecting results.

Reference: `sakura-pachinko/src/sim.ts` (the engine to port), `src/level.json` (geometry, 1 unit =
1 art pixel, y down), `scripts/check.ts` (40 seeds × 2 runs determinism + no stuck balls), `public/art/`.

## Step 1. Design the v0.2.0 machine model

Plan how `physics/` replaces the pin grid with Sakura's board (`sakura-board-design.md`): the machine
config built from Sakura's level data (polyline walls, pins, kickers, kinematic spinners, push zones,
nudge, pocket x-ranges and exit line, spawn range, units and timing), the engine's step order
(spawn → spinners → zones + nudge → step → pockets), and the new golden fixture for SPEC §1/§3.
Acceptance: a written design approved by Kevin.

## Step 2. Replace the machine in physics/ (and keep everything compiling)

Replace the v0.1.0 pin grid in `physics/` with machine v0.2.0, ported from Sakura's sim with our HMAC
spawn values and our result format; give the frontend a plain drawing of the new board (walls, pins,
kickers, spinners, pockets as shapes) so every workspace still builds; replace the SPEC golden fixture.
Acceptance: the same seed + round gives identical outcomes on repeat; a 40-seed × 2-run check finds
no divergence and no lost balls; all workspace tests and builds pass with the new golden fixture.

## Step 3. Draw the Sakura board from its art

Draw the board from Sakura's art (board.png at its pixel scale), the pinwheel / taiko sprites rotated
to the physics angle at each tick, the ball sprite, bell lamps that light when a ball passes, pocket labels.
Acceptance: a spinner's drawn angle equals its physics angle at that tick; pins and walls in the art
line up with the colliders (overlay test).

## Step 4. Add an admin command to switch the live config version

Add `npm run config-version:testnet -- <version>` (scripts/) that calls `round::set_config_version`
with the AdminCap, and refuses a version `physics/` does not run.
Acceptance: dry-run prints the transaction; an unknown version is refused; the deployment's Game
object shows the new version after a real call.

## Step 5. Switch testnet and prove it

Stop the operator, switch the game to v0.2.0, start the new operator and verifiers, play several rounds
from the 打つ handle (including one challenged round) and verify them.
Acceptance: every v0.2.0 round settles and verifies; all suites green.

## Step 6. Update the docs

SPEC.md §1 / §3 (the v0.2.0 machine and golden fixture), ARCHITECTURE.md, CODEMAPS, README.
