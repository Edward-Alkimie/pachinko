import { describe, expect, it } from 'vitest'
import { DEFAULT_CONFIG, type Frame } from '@pachinko/physics'
import {
  EFFECT_TICKS,
  PARTICLES_PER_TIER,
  formatSui,
  landedBetween,
  landingEvents,
  liveScore,
  particlesFor,
  pocketGlow,
  trailFor,
  unit,
} from './effects'

// Three balls: pocket 2 at tick 100, never landed, pocket 5 at tick 150.
const OUTCOMES = [2, -1, 5]
const LANDED_AT = [100, -1, 150]

describe('landingEvents', () => {
  it('lists balls whose effect is still running, with their age', () => {
    expect(landingEvents(OUTCOMES, LANDED_AT, 99)).toEqual([])
    expect(landingEvents(OUTCOMES, LANDED_AT, 100)).toEqual([{ ballId: 0, pocket: 2, landedAt: 100, age: 0 }])
    const both = landingEvents(OUTCOMES, LANDED_AT, 160)
    expect(both.map((e) => e.ballId)).toEqual([0, 2])
    expect(both[0].age).toBeCloseTo(60 / EFFECT_TICKS)
  })

  it('drops an effect once it has run its course', () => {
    expect(landingEvents(OUTCOMES, LANDED_AT, 100 + EFFECT_TICKS).map((e) => e.ballId)).toEqual([2])
  })
})

describe('pocketGlow', () => {
  it('lights the pockets that just caught a ball, freshest landing wins', () => {
    const glow = pocketGlow(
      [
        { ballId: 0, pocket: 2, landedAt: 0, age: 0.5 },
        { ballId: 1, pocket: 2, landedAt: 0, age: 0.25 },
      ],
      7,
    )
    expect(glow).toEqual([0, 0, 0.75, 0, 0, 0, 0])
  })
})

describe('landedBetween', () => {
  it('returns balls that landed after `from` and up to `to`', () => {
    expect(landedBetween(LANDED_AT, 99, 100)).toEqual([0])
    expect(landedBetween(LANDED_AT, 100, 149)).toEqual([])
    expect(landedBetween(LANDED_AT, 0, 1000)).toEqual([0, 2])
  })
})

describe('unit', () => {
  it('is stable and in [0, 1)', () => {
    expect(unit(3, 7)).toBe(unit(3, 7))
    for (let i = 0; i < 200; i++) {
      const u = unit(i, i * 3 + 1)
      expect(u).toBeGreaterThanOrEqual(0)
      expect(u).toBeLessThan(1)
    }
    expect(unit(1, 2)).not.toBe(unit(2, 1))
  })
})

describe('particlesFor', () => {
  const origin = { x: 24, y: 58 }

  it('throws more sparks for a jackpot pocket and starts them at the pocket mouth', () => {
    const event = { ballId: 4, pocket: 3, landedAt: 0, age: 0 }
    const large = particlesFor(event, origin, 'large', DEFAULT_CONFIG)
    expect(large).toHaveLength(PARTICLES_PER_TIER.large)
    expect(particlesFor(event, origin, 'small', DEFAULT_CONFIG)).toHaveLength(PARTICLES_PER_TIER.small)
    for (const p of large) expect(p).toMatchObject({ x: origin.x, y: origin.y, alpha: 1 })
  })

  it('is identical on every replay and fades as it ages', () => {
    const later = { ballId: 4, pocket: 3, landedAt: 0, age: 0.5 }
    const a = particlesFor(later, origin, 'medium', DEFAULT_CONFIG)
    expect(particlesFor(later, origin, 'medium', DEFAULT_CONFIG)).toEqual(a)
    expect(a.every((p) => p.alpha === 0.5)).toBe(true)
    expect(a.some((p) => p.y < origin.y)).toBe(true) // thrown upwards
  })
})

describe('trailFor', () => {
  const frames: Frame[] = [
    { tick: 2, balls: [{ id: 0, x: 1, y: 1 }] },
    { tick: 4, balls: [{ id: 0, x: 2, y: 2 }, { id: 1, x: 9, y: 9 }] },
    { tick: 6, balls: [{ id: 0, x: 3, y: 3 }, { id: 1, x: 8, y: 8 }] },
  ]

  it('returns the earlier positions of one ball, oldest first', () => {
    expect(trailFor(frames, 2, 0, 4)).toEqual([{ x: 1, y: 1 }, { x: 2, y: 2 }])
    expect(trailFor(frames, 2, 1, 4)).toEqual([{ x: 9, y: 9 }]) // not on the board in frame 0
    expect(trailFor(frames, 2, 0, 1)).toEqual([{ x: 2, y: 2 }])
    expect(trailFor(frames, 0, 0, 4)).toEqual([])
  })
})

describe('liveScore', () => {
  const payTable = { multipliersBps: [5_000, 10_000, 20_000, 100_000, 20_000, 10_000, 5_000], betMist: 10_000_000n }

  it('counts landed balls and adds up winnings with the contract payout rule', () => {
    // bet × Σ multipliers / (3 balls × 10 000): pocket 2 is 2×, pocket 5 is 1×, both active
    const active = [2, 4, 5]
    expect(liveScore(OUTCOMES, LANDED_AT, 99, payTable, active)).toEqual({ landed: 0, total: 3, winMist: 0n })
    expect(liveScore(OUTCOMES, LANDED_AT, 100, payTable, active)).toEqual({ landed: 1, total: 3, winMist: 6_666_666n })
    expect(liveScore(OUTCOMES, LANDED_AT, 200, payTable, active)).toEqual({ landed: 2, total: 3, winMist: 10_000_000n })
  })

  it("pays only balls in the round's active pockets", () => {
    // pocket 5 is not active this time: only pocket 2's 2× counts
    expect(liveScore(OUTCOMES, LANDED_AT, 200, payTable, [0, 2, 6]).winMist).toBe(6_666_666n)
    expect(liveScore(OUTCOMES, LANDED_AT, 200, payTable, [0, 1, 6]).winMist).toBe(0n)
    // active pockets unknown: nothing is counted as paying
    expect(liveScore(OUTCOMES, LANDED_AT, 200, payTable, null)).toEqual({ landed: 2, total: 3, winMist: 0n })
  })

  it('has no winnings without a pay table', () => {
    expect(liveScore(OUTCOMES, LANDED_AT, 200, null)).toEqual({ landed: 2, total: 3, winMist: null })
  })
})

describe('formatSui', () => {
  it('shows MIST as SUI with four decimals, rounded down', () => {
    expect(formatSui(0n)).toBe('0.0000')
    expect(formatSui(10_000_000n)).toBe('0.0100')
    expect(formatSui(6_666_666n)).toBe('0.0066')
    expect(formatSui(12_345_000_000n)).toBe('12.3450')
  })
})
