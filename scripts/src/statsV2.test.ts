import { describe, expect, it } from 'vitest'
import { LANTERN_FALLS_CONFIG, NEVER_LANDED, type RoundResultV2 } from '@pachinko/physics'
import { statsSeed, summarise } from './statsV2'

const round = (pockets: number[], endTick: number): RoundResultV2 => ({
  balls: pockets.map((p) => ({ pocket: p, bonus: p < 0 ? 0 : 6, flags: p < 0 ? 0 : p === 3 ? 0b11 : 0b10, landedTick: p < 0 ? NEVER_LANDED : 100 })),
  landingOrder: [],
  endTick,
  resultHash: '',
  frames: [],
  losses: pockets.filter((p) => p < 0).map((_, i) => ({ ballId: i, reason: 'timeout', tick: 1, x: 0, y: 0 })),
})

describe('stats:v2', () => {
  it('summarises pocket shares, losses, round length and bonuses', () => {
    const s = summarise([round([3, 5, -1], 1200), round([3, 0, 5], 2400)], LANTERN_FALLS_CONFIG)
    expect(s.rounds).toBe(2)
    expect(s.balls).toBe(6)
    expect(s.pocketShare).toEqual([0.2, 0, 0, 0.4, 0, 0.4, 0])
    expect(s.lost).toEqual({ timeout: 1 })
    expect(s.avgEndSeconds).toBe(15)
    expect(s.maxEndSeconds).toBe(20)
    expect(s.blessedShare).toBeCloseTo(2 / 6)
    expect(s.jumpedShare).toBeCloseTo(5 / 6)
  })

  it('uses fixed seeds', () => {
    expect(statsSeed(0)).toEqual(statsSeed(0))
    expect(statsSeed(0)).not.toEqual(statsSeed(1))
    expect(statsSeed(0)).toHaveLength(32)
  })
})
