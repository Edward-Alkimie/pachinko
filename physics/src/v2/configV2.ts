/**
 * Machine config v2 (Lantern Falls): the layout exported from Godot plus timing and the rule
 * constants that main.gd writes inline (line numbers in brackets). docs/SPEC.md §8.2.
 *
 * Every schedule is in ticks (120 per second), so the simulation needs no float `mod`.
 * Changing any value changes results → bump `version`.
 */
import type { Vec2 } from '../config'
import type { MachineLayout } from '../layout'
import { LANTERN_FALLS } from '../layouts/lanternFalls'

/**
 * Rapier's rules, plus `sum` (Godot Physics: bounce = clamp(a + b, 0, 1)). `sum` is baked in:
 * each solid's restitution becomes clamp(solid + marble, 0, 1), the marble's own becomes 0, rule max.
 */
export type CombineRule = 'average' | 'min' | 'multiply' | 'max' | 'sum'

/** On when `(tick + offset) mod period > onAfter`. */
export interface Schedule {
  readonly offset: number
  readonly period: number
  readonly onAfter: number
}

export interface RulesV2 {
  /** Gear spin multiplier during a storm [1630]. */
  readonly stormGearFactor: number
  /** Dragon's breath on-times, calm and storm [1618]; vertical jitter ± [1672]. */
  readonly breathCalm: Schedule
  readonly breathStorm: Schedule
  readonly breathJitter: number
  /** Wizard's updraft on-time [1621]; horizontal jitter ± [1674]. */
  readonly updraft: Schedule
  readonly updraftJitter: number
  /** Rune ring charged while `tick mod period < chargedBelow` [1590]; impulse per unit mass [1594]. */
  readonly runePeriod: number
  readonly runeChargedBelow: number
  readonly runeImpulse: Vec2
  readonly runeBonus: number
  readonly jumpBonus: number
  /** Velocity on leaving the portal [1611]. */
  readonly portalVelocity: Vec2
  readonly portalBonus: number
  /** Golem arm spring: torque −stiffness·d − damping·ω, and −sign(d)·kick when |d| > kickAngle [1637]. */
  readonly armStiffness: number
  readonly armDamping: number
  readonly armKickAngle: number
  readonly armKick: number
  /** Windmill idle drive: torque (dir·spin − ω)·gain while |ω| < spin [1648]. */
  readonly windmillGain: number
  /** Unstick: slower than `unstickSpeed` for more than `unstickTicks` → impulse (±jitter, up) per unit mass [1679]. */
  readonly unstickSpeed: number
  readonly unstickTicks: number
  readonly unstickJitter: number
  readonly unstickUp: number
  /** A marble below this y has fallen out [1685]. */
  readonly lostBelowY: number
}

export interface TimingV2 {
  readonly tickHz: number
  readonly ballsPerRound: number
  /** Ball i launches at the first tick ≥ i · launchIntervalTicks with fewer than maxInPlay marbles in play. */
  readonly launchIntervalTicks: number
  readonly maxInPlay: number
  /** A marble in play this long is lost (`marble_timeout`) [1685]. */
  readonly timeoutTicks: number
  /** Hard stop for the whole round. */
  readonly maxTicks: number
}

export interface MachineConfigV2 {
  readonly version: string
  readonly layout: MachineLayout
  readonly timing: TimingV2
  /** How two colliders' coefficients combine (Rapier rule; the more dominant rule of the pair wins). */
  readonly combine: { readonly restitution: CombineRule; readonly friction: CombineRule }
  readonly rules: RulesV2
}

const L = LANTERN_FALLS
const S = L.settings

export const LANTERN_FALLS_CONFIG: MachineConfigV2 = Object.freeze<MachineConfigV2>({
  version: 'pachinko-v0.2.0',
  layout: L,
  timing: {
    tickHz: 120,
    ballsPerRound: 100,
    launchIntervalTicks: Math.round(S.autofire_delay * 120), // 0.55 s → 66
    maxInPlay: S.max_marbles_in_play, // 12
    timeoutTicks: Math.round(S.marble_timeout * 120), // 35 s → 4200
    maxTicks: 36_000, // 300 s safety stop: with 12 in play a 100-ball round takes ≈ 200–220 s
  },
  combine: { restitution: 'max', friction: 'min' },
  rules: {
    stormGearFactor: 1.6,
    breathCalm: { offset: 0, period: 720, onAfter: 480 }, // fmod(t, 6) > 4
    breathStorm: { offset: 0, period: 360, onAfter: 192 }, // fmod(t, 3) > 1.6
    breathJitter: 1.5,
    updraft: { offset: 240, period: 900, onAfter: 600 }, // fmod(t + 2, 7.5) > 5
    updraftJitter: 1,
    runePeriod: 240, // fmod(t, 2) < 1.15
    runeChargedBelow: 138,
    runeImpulse: { x: 3.6, y: 0.3 },
    runeBonus: 1,
    jumpBonus: 5,
    portalVelocity: { x: 2.4, y: 0.5 },
    portalBonus: 2,
    armStiffness: 35,
    armDamping: 1.6,
    armKickAngle: 0.6,
    armKick: 60,
    windmillGain: 0.06,
    unstickSpeed: 0.08,
    unstickTicks: 144, // 1.2 s
    unstickJitter: 0.7,
    unstickUp: 0.9,
    lostBelowY: -3,
  },
})

export function scheduleOn(s: Schedule, tick: number): boolean {
  return (tick + s.offset) % s.period > s.onAfter
}

/** Sanity checks; returns problems (empty = OK). */
export function validateConfigV2(c: MachineConfigV2): string[] {
  const problems: string[] = []
  const t = c.timing
  if (t.tickHz !== c.layout.tickHz) problems.push(`tickHz ${t.tickHz} differs from the layout's ${c.layout.tickHz}`)
  for (const [name, v] of Object.entries(t)) {
    if (!Number.isInteger(v) || v < 1) problems.push(`timing.${name} must be a positive integer`)
  }
  if (t.maxTicks < (t.ballsPerRound - 1) * t.launchIntervalTicks + t.timeoutTicks) {
    problems.push('maxTicks is too short for every ball to launch and time out')
  }
  if (c.layout.settings.use_magnets) problems.push('magnet orbs are not supported in v2 (use_magnets must be false)')
  // Sensor overlap is tested against axis-aligned boxes (no Math.cos at runtime).
  const { rune, jump, portalIn, breath, updraft, pockets } = c.layout.sensors
  const named = [['rune', rune], ['jump', jump], ['portalIn', portalIn], ['breath', breath], ['updraft', updraft],
    ...pockets.map((p, i) => [`pocket ${i}`, p] as const)] as const
  for (const [name, s] of named) {
    if (s.kind === 'box' && s.angle !== 0) problems.push(`sensor ${name} must not be rotated`)
  }
  return problems
}
