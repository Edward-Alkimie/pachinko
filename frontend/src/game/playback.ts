/**
 * Pure helpers for playing back a simulated round in real time.
 *
 * The physics runs ahead of time (runRound), recording ball positions every
 * `recordEvery` ticks. Playback only has to answer "what does the board look
 * like N milliseconds after playback started?", which these functions compute.
 * They have no React or canvas code, so they're easy to test.
 */

const MS_PER_SECOND = 1000

/** Simulation tick reached after `elapsedMs` of real time (rounded down). */
export function tickAt(elapsedMs: number, tickHz: number): number {
  return Math.floor((elapsedMs / MS_PER_SECOND) * tickHz)
}

/**
 * The replay clock: `baseTick` was showing at real time `baseMs`; from there the tick advances at
 * `speed` × tickHz per second, or stands still while paused. Speed, pause and seek just re-anchor it.
 */
export interface PlaybackClock {
  readonly baseTick: number
  readonly baseMs: number
  readonly speed: number
  readonly paused: boolean
}

/** The tick the clock shows at real time `nowMs` (rounded down). */
export function clockTickAt(clock: PlaybackClock, nowMs: number, tickHz: number): number {
  if (clock.paused) return clock.baseTick
  return clock.baseTick + tickAt((nowMs - clock.baseMs) * clock.speed, tickHz)
}

/**
 * Index of the frame to show at `tick`.
 * runRound records frame i right after tick (i + 1) · recordEvery, so before
 * the first recording there's nothing to show yet → -1.
 * After the last frame we keep showing the last one.
 */
/**
 * The balls to draw at `tick`: the recorded frame's balls, minus any that have landed by then. Frames are
 * recorded every `recordEvery` ticks, so a ball that lands between two recordings (e.g. the last ball of a
 * round ending on an odd tick, after the last recording) would otherwise stay drawn above its pocket.
 */
export function ballsAt<B extends { readonly id: number }>(
  frameBalls: readonly B[],
  landedAtTick: readonly number[],
  tick: number,
): B[] {
  return frameBalls.filter((b) => {
    const landedAt = landedAtTick[b.id]
    return landedAt === undefined || landedAt < 0 || landedAt > tick
  })
}

export function frameIndexAt(tick: number, recordEvery: number, frameCount: number): number {
  const index = Math.floor(tick / recordEvery) - 1
  return Math.min(index, frameCount - 1)
}

/**
 * Balls launched by `tick`: ball i is created at tick i · launchIntervalTicks (physics seed.ts),
 * capped at the round size. 0 before the round starts (tick < 0).
 */
export function ballsLaunched(
  tick: number,
  timing: { readonly launchIntervalTicks: number; readonly ballsPerRound: number },
): number {
  if (tick < 0) return 0
  return Math.min(timing.ballsPerRound, Math.floor(tick / timing.launchIntervalTicks) + 1)
}

export interface Tally {
  /** Number of balls in each pocket so far. */
  readonly perPocket: readonly number[]
  /** Total balls that have landed so far. */
  readonly landed: number
}

/** Final counts per pocket for a full list of outcomes, plus the balls that never landed (`-1`). */
export function countOutcomes(
  outcomes: readonly number[],
  pocketCount: number,
): { readonly perPocket: readonly number[]; readonly never: number } {
  const perPocket: number[] = new Array(pocketCount).fill(0)
  let never = 0
  for (const pocket of outcomes) {
    if (pocket >= 0 && pocket < pocketCount) perPocket[pocket]++
    else never++
  }
  return { perPocket, never }
}

/**
 * Pocket counts as they'd look at `tick`: a ball only counts once its
 * landing tick has been reached, so the numbers fill in during playback.
 */
export function tallyAt(
  outcomes: readonly number[],
  landedAtTick: readonly number[],
  tick: number,
  pocketCount: number,
): Tally {
  const perPocket: number[] = new Array(pocketCount).fill(0)
  let landed = 0
  outcomes.forEach((pocket, ballId) => {
    const landedAt = landedAtTick[ballId]
    // pocket -1 = ball never landed; landedAt > tick = hasn't landed *yet*.
    if (pocket < 0 || landedAt < 0 || landedAt > tick) return
    perPocket[pocket]++
    landed++
  })
  return { perPocket, landed }
}
