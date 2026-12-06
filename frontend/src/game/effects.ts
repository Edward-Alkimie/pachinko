/**
 * Pure helpers for the board's effects: landing flashes, particles, ball trails and the live score.
 * Everything is derived from the round's result and the current tick (no randomness, no canvas), so the
 * same round always looks the same and these functions are easy to test.
 */
import type { Frame, MachineConfig } from '@pachinko/physics'
import { BPS, type PayTable, type Tier } from './payTable'

/** How long a landing effect lasts, in simulation ticks (0.6 s at 120 Hz). */
export const EFFECT_TICKS = 72

/** A ball that landed recently enough to still show its effect. */
export interface LandingEvent {
  readonly ballId: number
  readonly pocket: number
  readonly landedAt: number
  /** 0 = just landed, approaching 1 = effect about to end. */
  readonly age: number
}

/** Balls whose landing effect is visible at `tick`, in ball-id order. */
export function landingEvents(
  outcomes: readonly number[],
  landedAtTick: readonly number[],
  tick: number,
): LandingEvent[] {
  const events: LandingEvent[] = []
  outcomes.forEach((pocket, ballId) => {
    const landedAt = landedAtTick[ballId]
    if (pocket < 0 || landedAt < 0 || landedAt > tick) return
    const since = tick - landedAt
    if (since < EFFECT_TICKS) events.push({ ballId, pocket, landedAt, age: since / EFFECT_TICKS })
  })
  return events
}

/** Glow per pocket in 0..1: the freshest landing in that pocket wins. */
export function pocketGlow(events: readonly LandingEvent[], pocketCount: number): number[] {
  const glow: number[] = new Array(pocketCount).fill(0)
  for (const e of events) glow[e.pocket] = Math.max(glow[e.pocket], 1 - e.age)
  return glow
}

/** Balls that landed after tick `from` and up to tick `to` (for sounds), in ball-id order. */
export function landedBetween(landedAtTick: readonly number[], from: number, to: number): number[] {
  const ids: number[] = []
  landedAtTick.forEach((t, ballId) => {
    if (t >= 0 && t > from && t <= to) ids.push(ballId)
  })
  return ids
}

/** Stable pseudo-random number in [0, 1) from two integers (an integer hash, not crypto). */
export function unit(a: number, b: number): number {
  let h = Math.imul(a + 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x7f4a7c15, 0xc2b2ae35)
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b)
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35)
  return ((h ^ (h >>> 16)) >>> 0) / 2 ** 32
}

export interface Particle {
  readonly x: number
  readonly y: number
  /** Board units (cm). */
  readonly radius: number
  readonly alpha: number
}

/** Particles per burst by tier: a jackpot pocket throws more sparks. */
export const PARTICLES_PER_TIER: Readonly<Record<Tier, number>> = { small: 5, medium: 9, large: 18 }

/** Upward speed of the sparks (cm/s) and the gravity that pulls them back (cm/s²). */
const SPARK_SPEED = 18
const SPARK_GRAVITY = 60

/**
 * Sparks thrown up from the pocket mouth `origin` (board units) by one landing.
 * Each spark's direction and speed come from (ballId, index), so a replay looks identical.
 */
export function particlesFor(
  event: LandingEvent,
  origin: { readonly x: number; readonly y: number },
  tier: Tier,
  config: MachineConfig,
): Particle[] {
  const seconds = (event.age * EFFECT_TICKS) / config.timing.tickHz
  return Array.from({ length: PARTICLES_PER_TIER[tier] }, (_, i) => {
    // Fan of directions pointing up: -150° .. -30°.
    const angle = (-150 + 120 * unit(event.ballId, i * 2)) * (Math.PI / 180)
    const speed = SPARK_SPEED * (0.5 + unit(event.ballId, i * 2 + 1))
    return {
      x: origin.x + Math.cos(angle) * speed * seconds,
      y: origin.y + Math.sin(angle) * speed * seconds + 0.5 * SPARK_GRAVITY * seconds * seconds,
      radius: tier === 'large' ? 0.28 : 0.2,
      alpha: 1 - event.age,
    }
  })
}

/**
 * Where `ballId` was in the `length` frames before `frameIndex` (oldest first), for its motion trail.
 * Frames where the ball wasn't on the board are skipped.
 */
export function trailFor(
  frames: readonly Frame[],
  frameIndex: number,
  ballId: number,
  length: number,
): { readonly x: number; readonly y: number }[] {
  const points: { x: number; y: number }[] = []
  for (let i = Math.max(0, frameIndex - length); i < frameIndex; i++) {
    const ball = frames[i].balls.find((b) => b.id === ballId)
    if (ball) points.push({ x: ball.x, y: ball.y })
  }
  return points
}

export interface LiveScore {
  readonly landed: number
  readonly total: number
  /** Winnings so far in MIST, or null without a pay table. */
  readonly winMist: bigint | null
}

/**
 * Balls landed so far and the winnings they add up to. Uses the contract's payout rule
 * (`bet × Σ multipliers / (balls × 10 000)` over the balls in the round's active pockets, rounded down),
 * so once every ball is down it equals the payout of an honest round on that House.
 * Without `active` (null) no ball pays, since the paying pockets aren't known.
 */
export function liveScore(
  outcomes: readonly number[],
  landedAtTick: readonly number[],
  tick: number,
  payTable: PayTable | null,
  active: readonly number[] | null = null,
): LiveScore {
  let landed = 0
  let totalBps = 0n
  outcomes.forEach((pocket, ballId) => {
    const landedAt = landedAtTick[ballId]
    if (pocket < 0 || landedAt < 0 || landedAt > tick) return
    landed++
    if (payTable && active?.includes(pocket)) totalBps += BigInt(payTable.multipliersBps[pocket])
  })
  const total = outcomes.length
  const winMist =
    payTable && total > 0 ? (payTable.betMist * totalBps) / (BigInt(total) * BigInt(BPS)) : null
  return { landed, total, winMist }
}

/** MIST → `0.0123` SUI (4 decimals, rounded down). */
export function formatSui(mist: bigint): string {
  const tenThousandths = mist / 100_000n
  return `${tenThousandths / 10_000n}.${String(tenThousandths % 10_000n).padStart(4, '0')}`
}
