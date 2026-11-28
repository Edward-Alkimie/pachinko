import { describe, expect, it } from 'vitest'
import {
  FLAG_BLESSED,
  JACKPOT_X_PROVISIONAL,
  LANTERN_FALLS_CONFIG,
  NEVER_LANDED,
  payRulesFor,
  payoutFor,
  scoreRound,
  type BallRecord,
  type PayRules,
} from '../../src/index'

const RULES = payRulesFor(LANTERN_FALLS_CONFIG)
/** One HOARD landing starts the storm: lets pattern tests start right away. */
const QUICK_STORM: PayRules = { ...RULES, storm: { ...RULES.storm, hitsForStorm: 1 } }

interface Landing {
  readonly pocket: number
  readonly bonus?: number
  readonly blessed?: boolean
}

/** Balls landing one after another in the given pockets (`null` = a lost ball). */
function round(landings: readonly (Landing | number | null)[]) {
  const balls: BallRecord[] = landings.map((l, i) => {
    if (l === null) return { pocket: -1, bonus: 0, flags: 0, landedTick: NEVER_LANDED }
    const { pocket, bonus = 0, blessed = false } = typeof l === 'number' ? { pocket: l } : l
    return { pocket, bonus, flags: blessed ? FLAG_BLESSED : 0, landedTick: 100 + i }
  })
  const landingOrder = balls.flatMap((b, i) => (b.pocket < 0 ? [] : [i]))
  return { balls, landingOrder }
}

/** Patterns hit, as `pattern@ballId`. */
const hits = (s: ReturnType<typeof scoreRound>) => s.patterns.map((p) => `${p.pattern}@${p.ballId}`)

describe('payRulesFor (main.gd settings in basis points)', () => {
  it('converts the Godot pay settings', () => {
    expect(RULES.calmHoardBps).toBe(60_000) // hoard_payout_x 6
    expect(RULES.stormPocketBps).toEqual([20_000, 30_000, 50_000, 100_000, 50_000, 30_000, 20_000])
    expect(RULES.bonusPointBps).toBe(5_000) // bonus × bet × 0.5
    expect(RULES.patternBps).toEqual({
      twinDragons: 100_000,
      mirror: 100_000,
      wings: 120_000,
      staircase: 150_000,
      fullMoon: 200_000,
    })
    expect(JACKPOT_X_PROVISIONAL).toBe(500)
    expect(RULES.jackpot).toEqual({ mode: 'fixed', bps: 5_000_000 })
    expect(RULES.storm).toEqual({ hoardPocket: 3, hitsForStorm: 4, stormMarbles: 20 })
  })
})

describe('scoreRound: calm skies', () => {
  it('only the HOARD pays; a bonus is added only to a win', () => {
    const s = scoreRound(round([{ pocket: 1, bonus: 5 }, { pocket: 3, bonus: 5 }]), RULES)
    expect(s.balls.map((b) => b.totalBps)).toEqual([0, 60_000 + 25_000])
    expect(s.totalBps).toBe(85_000)
  })

  it('a blessed marble doubles the HOARD (before the bonus is added)', () => {
    const s = scoreRound(round([{ pocket: 3, bonus: 2, blessed: true }]), RULES)
    expect(s.balls[0]).toMatchObject({ baseBps: 120_000, bonusBps: 10_000, totalBps: 130_000 })
  })

  it('skips lost balls', () => {
    const s = scoreRound(round([null, 3, null]), RULES)
    expect(s.balls.map((b) => b.ballId)).toEqual([1])
    expect(s.totalBps).toBe(60_000)
  })
})

describe('scoreRound: storm mode', () => {
  it('starts after the 4th HOARD (which is still paid as calm) and lasts 20 landings', () => {
    const s = scoreRound(round([3, 3, 3, 3, ...new Array(20).fill(0), 0]), RULES)
    expect(s.storms).toBe(1)
    expect(s.balls[3]).toMatchObject({ inStorm: false, stormAfter: true, baseBps: 60_000 })
    expect(s.balls.slice(4, 24).every((b) => b.inStorm && b.baseBps === 20_000)).toBe(true)
    expect(s.balls[23].stormAfter).toBe(false)
    expect(s.balls[24]).toMatchObject({ inStorm: false, baseBps: 0 }) // calm again: pocket 0 is out
  })

  it('needs 4 new lanterns after a storm (they go out when it ends)', () => {
    const s = scoreRound(round([3, 3, 3, 3, ...new Array(20).fill(1), 3, 3, 3]), RULES)
    expect(s.storms).toBe(1)
    expect(s.balls.at(-1)?.stormAfter).toBe(false)
  })

  it('pays every pocket its storm value, a bonus on top', () => {
    const s = scoreRound(round([3, { pocket: 2, bonus: 1 }]), QUICK_STORM)
    expect(s.balls[1]).toMatchObject({ inStorm: true, baseBps: 50_000, bonusBps: 5_000 })
  })

  it('Twin Dragons: same pocket twice in a row; Mirror: a mirrored pair (p + q = 6)', () => {
    expect(hits(scoreRound(round([3, 5, 5]), QUICK_STORM))).toEqual(['twinDragons@2'])
    expect(hits(scoreRound(round([3, 1, 5]), QUICK_STORM))).toEqual(['mirror@2'])
    expect(hits(scoreRound(round([3, 2, 4, 0]), QUICK_STORM))).toEqual(['mirror@2'])
  })

  it('Staircase: three neighbouring pockets in order, up or down', () => {
    expect(hits(scoreRound(round([3, 0, 1, 2]), QUICK_STORM))).toEqual(['staircase@3'])
    expect(hits(scoreRound(round([3, 6, 5, 4]), QUICK_STORM))).toEqual(['staircase@3'])
    expect(hits(scoreRound(round([3, 0, 2, 1]), QUICK_STORM))).toEqual([])
  })

  it('Dragon Wings: both outer pockets in one storm, paid once', () => {
    // storm hits 0, 2, 6 → wings; then 0 (6 + 0 = 6) and 6 (0 + 6 = 6) are mirrors, no second wings
    expect(hits(scoreRound(round([3, 0, 2, 6, 0, 6]), QUICK_STORM))).toEqual(['wings@3', 'mirror@4', 'mirror@5'])
  })

  it('Full Moon: all 7 pockets in one storm, paid once', () => {
    const s = scoreRound(round([3, 4, 6, 1, 3, 0, 2, 5, 2]), QUICK_STORM)
    expect(hits(s)).toContain('fullMoon@7')
    expect(hits(s).filter((h) => h.startsWith('fullMoon'))).toHaveLength(1)
  })

  it('Grand Lantern Jackpot: HOARD three times in a row clears the hits and pays alone', () => {
    // ball 0 starts the storm (calm). Storm hits: 3 (ball 1), 3 → twin (ball 2), 3 → jackpot (ball 3), cleared.
    const s = scoreRound(round([3, 3, 3, 3, 3]), QUICK_STORM)
    expect(hits(s)).toEqual(['twinDragons@2', 'jackpot@3'])
    expect(s.jackpots).toBe(1)
    expect(s.balls[3].patternBps).toBe(5_000_000)
    expect(s.balls[4].patternBps).toBe(0) // the hit list restarted at ball 4
  })

  it('in pool mode the jackpot is reported but pays 0 bps (the arcade pays its pool)', () => {
    const s = scoreRound(round([3, 3, 3, 3]), { ...QUICK_STORM, jackpot: { mode: 'pool' } })
    expect(s.jackpots).toBe(1)
    expect(s.balls[3].patternBps).toBe(0)
  })
})

describe('payoutFor', () => {
  it('bet × Σ win_bps / (balls × 10 000), rounded down', () => {
    expect(payoutFor(10_000_000n, 85_000, 100)).toBe(850_000n)
    expect(payoutFor(10_000_000n, 1, 3)).toBe(333n)
    expect(payoutFor(10_000_000n, 0, 100)).toBe(0n)
    expect(payoutFor(2n ** 60n, 5_000_000, 1)).toBe(2n ** 60n * 500n)
  })

  it('rejects a bad ball count or a negative total', () => {
    expect(() => payoutFor(1n, 1, 0)).toThrow()
    expect(() => payoutFor(1n, -1, 1)).toThrow()
  })
})
