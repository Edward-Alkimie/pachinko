import { beforeAll, describe, expect, it } from 'vitest'
import { LANTERN_FALLS_CONFIG, initPhysics, parseSeed, type BallScore, type PatternHit } from '@pachinko/physics'
import { ARCADE_RULES, createArcade, winCredits } from './arcade'

const SEED = parseSeed('000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f')
const S = LANTERN_FALLS_CONFIG.layout.settings

beforeAll(async () => {
  await initPhysics()
})

const ball = (b: Partial<BallScore>): BallScore => ({
  ballId: 0,
  pocket: 3,
  inStorm: false,
  stormAfter: false,
  baseBps: 0,
  bonusBps: 0,
  patternBps: 0,
  totalBps: 0,
  ...b,
})

describe('winCredits (main.gd finish_marble / pay_pattern, credits per marble)', () => {
  it('pays base and bonus × bet, the bonus rounded like Godot', () => {
    // calm HOARD 6× at bet 3 = 18; 1 bonus point × 0.5 × 3 = 1.5 → 2
    expect(winCredits(ball({ baseBps: 60_000, bonusBps: 5_000 }), [], 3, 500)).toEqual({ win: 20, jackpot: false })
  })

  it('pays each pattern × bet and the whole jackpot pool', () => {
    const patterns: PatternHit[] = [
      { ballId: 0, pattern: 'twinDragons', bps: 100_000 },
      { ballId: 0, pattern: 'jackpot', bps: 0 },
    ]
    expect(winCredits(ball({ baseBps: 100_000, inStorm: true }), patterns, 2, 777)).toEqual({ win: 20 + 20 + 777, jackpot: true })
  })
})

describe('createArcade', () => {
  it('starts like Godot: 200 credits, bet 1, jackpot 500', () => {
    const a = createArcade(LANTERN_FALLS_CONFIG, SEED)
    try {
      expect(a.state).toMatchObject({ credits: S.starting_credits, bet: 1, jackpot: S.jackpot_seed, lanterns: 0, storm: false })
      expect(ARCADE_RULES.jackpot).toEqual({ mode: 'pool' })
    } finally {
      a.free()
    }
  })

  it('each marble costs the bet and feeds the jackpot ceil(bet × 10 %)', () => {
    const a = createArcade(LANTERN_FALLS_CONFIG, SEED)
    try {
      a.changeBet(+9)
      expect(a.state.bet).toBe(10)
      a.changeBet(+5)
      expect(a.state.bet).toBe(S.max_bet) // clamped
      expect(a.fire()).toBe(true)
      expect(a.state).toMatchObject({ credits: 190, jackpot: 501, inPlay: 1 })
      a.changeBet(-20)
      expect(a.state.bet).toBe(1)
    } finally {
      a.free()
    }
  })

  it('will not fire without credits, nor past 12 marbles in play', () => {
    const a = createArcade(LANTERN_FALLS_CONFIG, SEED)
    try {
      for (let i = 0; i < 12; i++) expect(a.fire()).toBe(true)
      expect(a.fire()).toBe(false)
      expect(a.state.inPlay).toBe(12)
      a.reset()
      expect(a.state).toMatchObject({ credits: 200, inPlay: 0, jackpot: 500 })
      a.changeBet(+9)
      for (let i = 0; i < 20; i++) a.fire()
      expect(a.state.credits).toBe(80) // 12 fired; the rest refused while 12 are in play
    } finally {
      a.free()
    }
  })

  it('holding the trigger auto-fires every 0.55 s (66 ticks)', () => {
    const a = createArcade(LANTERN_FALLS_CONFIG, SEED)
    try {
      a.setTrigger(true)
      for (let i = 0; i < 66 * 3; i++) a.step()
      expect(200 - a.state.credits).toBe(3)
    } finally {
      a.free()
    }
  })

  it('test mode fires for free and keeps the books: credits = start − spent + won', () => {
    const a = createArcade(LANTERN_FALLS_CONFIG, SEED)
    try {
      a.toggleTest()
      expect(a.state.testMode).toBe(true)
      let won = 0
      let landed = 0
      for (let i = 0; i < 120 * 60; i++) {
        for (const l of a.step().landings) {
          won += l.win
          landed++
        }
      }
      expect(landed).toBeGreaterThan(0)
      expect(a.state.credits).toBe(200 + won)
      expect(a.state.totalLanded).toBe(landed)
      expect(a.state.pocketCounts.reduce((x, y) => x + y, 0)).toBe(landed)
      a.clearStats()
      expect(a.state.totalLanded).toBe(0)
    } finally {
      a.free()
    }
  })
})
