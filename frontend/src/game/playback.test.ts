import { describe, expect, it } from 'vitest'
import { DEFAULT_CONFIG } from '@pachinko/physics'
import { ballsAt, ballsLaunched, clockTickAt, countOutcomes, frameIndexAt, tallyAt, tickAt } from './playback'

describe('clockTickAt', () => {
  const clock = { baseTick: 100, baseMs: 5_000, speed: 1, paused: false }

  it('counts ticks from the anchor at the clock speed (120 Hz)', () => {
    expect(clockTickAt(clock, 5_000, 120)).toBe(100)
    expect(clockTickAt(clock, 6_000, 120)).toBe(220)
    expect(clockTickAt({ ...clock, speed: 4 }, 6_000, 120)).toBe(580)
    expect(clockTickAt({ ...clock, speed: 16 }, 5_500, 120)).toBe(1060)
  })

  it('stands still while paused', () => {
    expect(clockTickAt({ ...clock, paused: true }, 60_000, 120)).toBe(100)
  })
})

describe('ballsLaunched', () => {
  const timing = DEFAULT_CONFIG.timing
  const every = timing.launchIntervalTicks
  const last = timing.ballsPerRound - 1

  it('launches ball i at tick i × launchIntervalTicks (physics seed.ts)', () => {
    expect(ballsLaunched(0, timing)).toBe(1)
    expect(ballsLaunched(every - 1, timing)).toBe(1)
    expect(ballsLaunched(every, timing)).toBe(2)
    expect(ballsLaunched(last * every - 1, timing)).toBe(last)
  })

  it('stops at the round size', () => {
    expect(ballsLaunched(last * every, timing)).toBe(timing.ballsPerRound)
    expect(ballsLaunched(100_000, timing)).toBe(timing.ballsPerRound)
  })

  it('is 0 before the first tick', () => {
    expect(ballsLaunched(-1, timing)).toBe(0)
  })
})

describe('tickAt', () => {
  it('converts elapsed milliseconds to a simulation tick at 120 Hz', () => {
    expect(tickAt(0, 120)).toBe(0)
    expect(tickAt(1000, 120)).toBe(120)
    expect(tickAt(16.7, 120)).toBe(2)
  })
})

describe('frameIndexAt', () => {
  // frames are recorded after ticks 2, 4, 6, ... → frame i has tick 2(i+1)
  it('returns -1 before the first recorded frame', () => {
    expect(frameIndexAt(0, 2, 10)).toBe(-1)
    expect(frameIndexAt(1, 2, 10)).toBe(-1)
  })

  it('returns the latest frame recorded at or before the tick', () => {
    expect(frameIndexAt(2, 2, 10)).toBe(0)
    expect(frameIndexAt(3, 2, 10)).toBe(0)
    expect(frameIndexAt(4, 2, 10)).toBe(1)
  })

  it('stops at the last frame', () => {
    expect(frameIndexAt(1000, 2, 10)).toBe(9)
  })
})

describe('tallyAt', () => {
  const outcomes = [0, 2, 2, -1, 1]
  const landedAtTick = [10, 20, 30, -1, 40]

  it('counts only balls that have landed by the given tick', () => {
    expect(tallyAt(outcomes, landedAtTick, 0, 3)).toEqual({ perPocket: [0, 0, 0], landed: 0 })
    expect(tallyAt(outcomes, landedAtTick, 25, 3)).toEqual({ perPocket: [1, 0, 1], landed: 2 })
    expect(tallyAt(outcomes, landedAtTick, 999, 3)).toEqual({ perPocket: [1, 1, 2], landed: 4 })
  })
})

describe('countOutcomes', () => {
  it('counts balls per pocket and the ones that never landed', () => {
    expect(countOutcomes([0, 2, 2, -1, 1, -1], 3)).toEqual({ perPocket: [1, 1, 2], never: 2 })
    expect(countOutcomes(new Array(5).fill(-1), 3)).toEqual({ perPocket: [0, 0, 0], never: 5 })
  })
})

describe('ballsAt', () => {
  const balls = [
    { id: 0, x: 10, y: 147 },
    { id: 1, x: 50, y: 80 },
  ]

  it('drops a ball that landed after its frame was recorded (the last ball of an odd-tick round)', () => {
    // frame recorded at tick 2136; ball 0 lands at 2137, the round's last tick
    expect(ballsAt(balls, [2137, -1], 2137)).toEqual([balls[1]])
    expect(ballsAt(balls, [2137, -1], 2136)).toEqual(balls)
  })

  it('keeps balls that have not landed (or never land)', () => {
    expect(ballsAt(balls, [-1, -1], 5000)).toEqual(balls)
  })
})
