/**
 * Machine configuration for `pachinko-v0.2.0`: the Sakura shrine board (docs/plans/sakura-board-design.md).
 *
 * Units: 1 unit = 1 pixel of the board art (board.png, 120 × 200) and seconds. Coordinates: origin at the
 * top-left, x to the right, y DOWN (same as the canvas), so gravity is +y.
 *
 * The geometry is Sakura's level data (./sakuraLevel.ts) unchanged. Every value is fixed so the frontend,
 * physics-service and verifier all build the identical board. Changing any value = a new `version`.
 */
import { SAKURA_LEVEL } from './sakuraLevel'

export interface Vec2 {
  readonly x: number
  readonly y: number
}

export interface Material {
  readonly restitution: number
  readonly friction: number
}

export interface BallSpec extends Material {
  readonly radius: number
  readonly density: number
}

export interface Circle {
  readonly x: number
  readonly y: number
  readonly r: number
}

/** A bumper: balls leave it faster than they hit it (restitution > 1, combine rule Max). */
export interface Kicker extends Circle {
  readonly restitution: number
}

/** A wall or rail: a chain of segments through `points`. */
export interface Polyline {
  readonly points: readonly Vec2[]
}

/** One arm of a spinner: a box placed relative to the spinner's centre (offsets precomputed, no trig at run time). */
export interface SpinnerArm {
  readonly x: number
  readonly y: number
  readonly angle: number
  readonly halfLength: number
  readonly halfWidth: number
}

/** A kinematic spinner: its angle is ω · tick · dt (spinnerAngle), never accumulated. */
export interface Spinner {
  readonly name: string
  /** Art sprite drawn for it. */
  readonly sprite: 'taiko' | 'pinwheel'
  readonly x: number
  readonly y: number
  /** Angular speed in rad/s. */
  readonly omega: number
  readonly hubRadius: number
  readonly armLength: number
  readonly arms: readonly SpinnerArm[]
}

/** A push zone: every tick, a ball inside the rectangle gets `force · dt · mass` as an impulse. */
export interface Zone {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
  readonly force: Vec2
}

/**
 * Anti-stuck rule: a ball slower than `speedBelow` for `afterTicks` ticks in a row gets one impulse of
 * `impulse · mass`, x direction + when (tick + ballId) is even, − when odd. Deterministic, no seed.
 */
export interface Nudge {
  readonly speedBelow: number
  readonly afterTicks: number
  readonly impulse: Vec2
}

/** A bell: its body is a pin (in `pins`); the ring around it lights when a ball passes. Display only. */
export interface Bell {
  readonly x: number
  readonly y: number
  readonly r: number
  readonly ringRadius: number
}

export interface Pocket {
  readonly id: number
  readonly xMin: number
  readonly xMax: number
}

export interface Launcher {
  /** Centre of the spawn line. */
  readonly x: number
  readonly y: number
  /** Balls start within x ± spreadX (picked from the seed). */
  readonly spreadX: number
  /** Initial horizontal speed within ± maxVx (picked from the seed). */
  readonly maxVx: number
}

export interface Timing {
  readonly tickHz: number
  readonly launchIntervalTicks: number
  readonly ballsPerRound: number
  /** Hard stop: balls not in a pocket by then count as outcome -1. */
  readonly maxTicks: number
}

export interface MachineConfig {
  readonly version: string
  readonly board: { readonly width: number; readonly height: number }
  readonly gravity: Vec2
  readonly ball: BallSpec
  /** Walls, rails and pins. */
  readonly material: Material
  /** Spinner hubs and arms. */
  readonly spinnerMaterial: Material
  readonly walls: readonly Polyline[]
  readonly pins: readonly Circle[]
  readonly kickers: readonly Kicker[]
  readonly spinners: readonly Spinner[]
  readonly zones: readonly Zone[]
  readonly nudge: Nudge
  readonly pockets: readonly Pocket[]
  /** A ball below this y has landed; its pocket is chosen by x. */
  readonly exitY: number
  readonly bells: readonly Bell[]
  readonly launcher: Launcher
  readonly timing: Timing
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object') {
    Object.values(value).forEach(deepFreeze)
    Object.freeze(value)
  }
  return value
}

const L = SAKURA_LEVEL
const BOARD = { width: 120, height: 200 } as const

/** Sakura counts a pocket as floor((x − x0) / width) clamped to 0..count−1: the outer pockets run to the edges. */
function sakuraPockets(): Pocket[] {
  const { x0, width, count } = L.pocket
  return Array.from({ length: count }, (_, id) => ({
    id,
    xMin: id === 0 ? 0 : x0 + id * width,
    xMax: id === count - 1 ? BOARD.width : x0 + (id + 1) * width,
  }))
}

export const DEFAULT_CONFIG: MachineConfig = deepFreeze({
  version: 'pachinko-v0.2.0',
  board: BOARD,
  gravity: { x: 0, y: 700 },
  ball: { radius: L.ball_radius, density: 1, restitution: 0.45, friction: 0.1 },
  material: { restitution: 0.45, friction: 0.1 },
  spinnerMaterial: { restitution: 0.5, friction: 0.2 },
  walls: L.fixed.flatMap((f) => (f.s === 'poly' ? [{ points: f.pts.map(([x, y]) => ({ x, y })) }] : [])),
  pins: L.fixed.flatMap((f) => (f.s === 'circle' && !('kicker' in f) ? [{ x: f.x, y: f.y, r: f.r }] : [])),
  kickers: L.fixed.flatMap((f) => (f.s === 'circle' && 'kicker' in f ? [{ x: f.x, y: f.y, r: f.r, restitution: 1.3 }] : [])),
  spinners: L.spinners.map((s) => ({
    name: s.name,
    sprite: s.sprite,
    x: s.cx,
    y: s.cy,
    omega: s.omega,
    hubRadius: 1.5,
    armLength: s.arm_length,
    arms: s.arm_colliders.map((a) => ({ x: a.cx, y: a.cy, angle: a.angle, halfLength: a.half_len, halfWidth: a.half_w })),
  })),
  zones: L.zones.map((z) => ({ x: z.x, y: z.y, width: z.w, height: z.h, force: { x: z.force[0], y: z.force[1] } })),
  nudge: { speedBelow: 3, afterTicks: 60, impulse: { x: 25, y: -20 } },
  pockets: sakuraPockets(),
  exitY: L.pocket.exit_y,
  bells: L.bells.map((b) => ({ x: b.x, y: b.y, r: b.r, ringRadius: b.ring_r })),
  // x ∈ [41, 81] and vx ∈ ±30: Sakura's spawn range, drawn from the seed by deriveLaunch (SPEC §2).
  launcher: { x: (L.spawn.x_min + L.spawn.x_max) / 2, y: L.spawn.y, spreadX: (L.spawn.x_max - L.spawn.x_min) / 2, maxVx: 30 },
  timing: { tickHz: 120, launchIntervalTicks: 18, ballsPerRound: 100, maxTicks: 120 * 240 },
})

export function ballsPerSecond(config: MachineConfig): number {
  return config.timing.tickHz / config.timing.launchIntervalTicks
}

/** A spinner's angle at `tick`: ω · tick · dt. A pure function of the tick, so it never drifts. */
export function spinnerAngle(spinner: Spinner, tick: number, tickHz: number): number {
  return spinner.omega * tick * (1 / tickHz)
}

// ---------- validation ----------

function checkPositive(config: MachineConfig): string[] {
  const values: Record<string, number> = {
    'board.width': config.board.width,
    'board.height': config.board.height,
    'ball.radius': config.ball.radius,
    'ball.density': config.ball.density,
    'timing.tickHz': config.timing.tickHz,
    'timing.launchIntervalTicks': config.timing.launchIntervalTicks,
    'timing.ballsPerRound': config.timing.ballsPerRound,
  }
  return Object.entries(values)
    .filter(([, v]) => !(Number.isFinite(v) && v > 0))
    .map(([name, v]) => `${name} must be a positive number (got ${v})`)
}

function checkPockets(config: MachineConfig): string[] {
  const { pockets, board } = config
  if (pockets.length === 0) return ['at least one pocket is required']
  const errors: string[] = []
  if (pockets[0].xMin !== 0) errors.push('first pocket must start at x = 0')
  if (pockets[pockets.length - 1].xMax !== board.width) errors.push('last pocket must end at the board width')
  pockets.forEach((p, i) => {
    if (p.id !== i) errors.push(`pocket ids must be 0..n-1 in order (pocket ${i} has id ${p.id})`)
    if (p.xMax <= p.xMin) errors.push(`pocket ${i} has zero or negative width`)
    if (i > 0 && p.xMin !== pockets[i - 1].xMax) errors.push(`pocket ${i} must start where pocket ${i - 1} ends (gap or overlap)`)
  })
  return errors
}

function inside(config: MachineConfig, x: number, y: number): boolean {
  return x >= 0 && x <= config.board.width && y >= 0 && y <= config.board.height
}

function checkParts(config: MachineConfig): string[] {
  const errors: string[] = []
  const { x, y, spreadX } = config.launcher
  const r = config.ball.radius
  if (x - spreadX - r <= 0 || x + spreadX + r >= config.board.width || y - r <= 0 || y >= config.exitY) {
    errors.push('launch zone (x ± spreadX, y) must be inside the board, above the exit line')
  }
  if (!(config.exitY > 0 && config.exitY < config.board.height)) errors.push('exitY must be inside the board')
  config.spinners.forEach((s) => {
    if (!inside(config, s.x - s.armLength, s.y - s.armLength) || !inside(config, s.x + s.armLength, s.y + s.armLength)) {
      errors.push(`spinner ${s.name} must be inside the board`)
    }
  })
  config.zones.forEach((z, i) => {
    if (!inside(config, z.x, z.y) || !inside(config, z.x + z.width, z.y + z.height)) errors.push(`zone ${i} must be inside the board`)
  })
  return errors
}

function checkTiming(config: MachineConfig): string[] {
  const { tickHz, launchIntervalTicks, ballsPerRound, maxTicks } = config.timing
  const errors: string[] = []
  if (!Number.isInteger(tickHz) || !Number.isInteger(launchIntervalTicks)) {
    errors.push('tickHz and launchIntervalTicks must be integers')
  }
  const lastLaunchTick = (ballsPerRound - 1) * launchIntervalTicks
  if (!(maxTicks > lastLaunchTick)) {
    errors.push(`maxTicks (${maxTicks}) must be greater than the last launch tick (${lastLaunchTick})`)
  }
  return errors
}

/** Returns a list of problems; an empty list means the config is valid. */
export function validateConfig(config: MachineConfig): string[] {
  return [...checkPositive(config), ...checkPockets(config), ...checkParts(config), ...checkTiming(config)]
}
