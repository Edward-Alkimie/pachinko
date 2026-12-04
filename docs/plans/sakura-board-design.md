# Design: machine `pachinko-v0.2.0` (step 1 of `sakura-board.md`)

## Goal
Replace today's pin grid (`pachinko-v0.1.0`) in `physics/` with Sakura's shrine board. **One machine
only** (decided 2026-12-02): the old board is removed. The seed derivation (SPEC §2) and the result
format and hash (SPEC §3) stay the same, so the contract, operator, verifier and committee need no change.

## 1. The machine config (`physics/src/config.ts`, replaces today's `MachineConfig`)

```ts
interface MachineConfig {
  version: 'pachinko-v0.2.0'
  units: 'art px'                    // 1 unit = 1 pixel of board.png (120 × 200), y down
  board: { width: 120; height: 200 }
  gravity: { x: 0; y: 700 }
  ball: { radius: 2; density: 1; restitution: 0.45; friction: 0.1 }
  launcher: { x: 61; y: 37.5; spreadX: 20; maxVx: 30 }        // = Sakura spawn x ∈ [41, 81], vx ∈ ±30
  timing: { tickHz: 120; launchIntervalTicks: 18; ballsPerRound: 100; maxTicks: 28_800 }
  material: { restitution: 0.45; friction: 0.1 }               // walls and pins
  walls: Polyline[]                  // dome + rails + deflectors (13 polylines)
  pins: Circle[]                     // 50 fixed circles: the pins and the 2 bell bodies (balls bounce off them)
  kickers: Circle[]                  // 2 bumpers, restitution 1.3, combine rule Max
  spinners: Spinner[]                // 3: centre, ω, hub radius 1.5, arm boxes (precomputed offsets), sprite
  zones: Zone[]                      // 2 push zones: rect + force
  nudge: { speedBelow: 3; afterTicks: 60; impulse: { x: 25; y: -20 } }  // direction ± by (tick + id) % 2
  pockets: Pocket[]                  // 7 x-ranges; outer two run to the board edge (= Sakura's clamp)
  exitY: 148                         // a ball below this has landed
  bells: Bell[]                      // the ring around each bell: drawn and lit only, not in the result
}
```

- The geometry lives in `physics/src/sakura-board.json`, a frozen copy of `sakura-pachinko/src/level.json`
  (geometry is part of the machine: any change = a new version). `config.ts` reads it into the typed,
  deep-frozen `DEFAULT_CONFIG`.
- Removed with the old board: `PinGrid`, `wallThickness`, `pocketDepth`, `dividerThickness`, `buildPins`,
  `buildWalls`, `buildDividers` and their validation. `pocketCentres` stays (pocket labels) and is
  computed from the new pockets and `exitY`.
- `validateConfig` checks the new shape: 7 pockets covering 0..width with no gaps or overlaps, launcher
  range inside the board, `maxTicks` > last launch tick, spinners and zones inside the board, version set.

## 2. Engine (`runRound`, same signature and return type)

Ported from `sakura-pachinko/src/sim.ts`, in this fixed order each tick:
1. spawn the ball whose launch tick is now (ball-id order); x, vx from `deriveLaunch` (HMAC, SPEC §2)
2. spinners: `setNextKinematicRotation(ω · (tick + 1) · dt)`, never accumulated
3. in ball-id order: push-zone impulses (`force · dt · mass`), then the nudge watchdog
4. `world.step()`
5. in ball-id order: a ball with `y > exitY` has landed → pocket by x, removed

- World build order is fixed: one fixed body with walls (polylines), pins, kickers in file order; then
  each spinner's kinematic body with its hub and arms.
- Returns `outcomes`, `landedAtTick`, `endTick`, `resultHash` (unchanged formula; it includes the version)
  and `frames` (ball positions). Spinner angles aren't recorded: they're `ω · tick · dt`, so drawing computes them.
- Same Rapier package and version (`rapier2d-deterministic-compat` 0.21.0) as today and as Sakura.
- On purpose different from Sakura's own sim: HMAC spawn values instead of its FNV/mulberry RNG, our
  result format and SHA-256 hash instead of `traceHash`, balls removed in id order. So results won't equal
  Sakura's demo for the "same" seed. That's expected: ours is the one the chain checks.

## 3. Tests (written first, `physics/tests/`)

- **Determinism:** same seed + round twice → identical outcomes, landing ticks and hash.
- **Health:** 40 seeds × 2 runs → no divergence, **no ball lost** (all 100 land before maxTicks); every
  pocket gets balls across the 40 rounds.
- **Golden fixture:** seed `000102…1f`, round 1 → outcomes and hash recorded once; it replaces the v0.1.0
  fixture in SPEC §3 and in the frontend / physics-service golden tests.
- **Spinners:** after N ticks a spinner's body angle equals `ω · N · dt`.
- **Config:** the shipped config validates clean; broken ones (gap between pockets, launcher outside) fail.
- Existing seed / hash tests (SPEC §2 and the hash encoding) pass unchanged.

## 4. Outside physics/ in step 2 (to keep every workspace green)

- Frontend drawing reads only the new config: a plain board (walls as polylines, pins, kickers, spinners
  at ω·tick·dt, pocket bands and labels, ball circles) on a canvas sized from `board` and a scale. Step 3
  replaces the look with Sakura's art.
- Golden-hash tests in the frontend, physics-service and `docs.test.ts` move to the new fixture.
- physics-service, scripts and chain code use `DEFAULT_CONFIG` only, so they follow automatically.

## Risks

- **Stuck balls** on the new geometry: covered by the nudge (ported as is) and the 40-seed check; a lost
  ball is still a valid outcome (`-1`), never a crash.
- **Pocket boundaries:** Sakura counts by `floor((x − 8) / 15)` clamped to 0..6; our x-ranges reproduce
  that exactly (pocket 0 = x < 23, pocket 6 = x ≥ 98).
- **Old rounds:** v0.1.0 rounds (#1–#14) lose their in-browser replay; their chain record still shows.
