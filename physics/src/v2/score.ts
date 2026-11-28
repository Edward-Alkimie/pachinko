/**
 * Scoring v2 (docs/SPEC.md §8.4): what each landed marble wins, ported from main.gd
 * `finish_marble` [1458] and `storm_pocket` [1547]. Wins are in basis points of one ball's stake
 * (10 000 = 1×); the round payout is `bet × Σ win_bps / (balls × 10 000)`, rounded down.
 *
 * Per landed ball, in landing order (lost balls are skipped):
 *   1. base: calm → HOARD pays `calmHoardBps`, others 0; storm → `stormPocketBps[pocket]`
 *   2. blessed (went through the portal) and HOARD → base × 2
 *   3. bonus points × `bonusPointBps`, added only when the base win > 0
 *   4. storm only: patterns (jackpot first, which clears the hit list and stops the check)
 *   5. lanterns / storm countdown via `afterLanding` (the same function the physics uses)
 */
import type { MachineConfigV2 } from './configV2'
import { FLAG_BLESSED, type BallRecord } from './hashV2'
import { CALM, afterLanding, type StormRules, type StormState } from './storm'

export const BPS = 10_000
/** Fixed on-chain jackpot, × one ball's stake. Provisional: chosen for real in plan step 4a. */
export const JACKPOT_X_PROVISIONAL = 500

export type PatternName = 'jackpot' | 'twinDragons' | 'mirror' | 'staircase' | 'wings' | 'fullMoon'

export interface PayRules {
  readonly storm: StormRules
  readonly calmHoardBps: number
  readonly stormPocketBps: readonly number[]
  readonly bonusPointBps: number
  readonly patternBps: {
    readonly twinDragons: number
    readonly mirror: number
    readonly wings: number
    readonly staircase: number
    readonly fullMoon: number
  }
  /** `fixed`: pays `bps` (on-chain). `pool`: reported only; the arcade pays its growing pool. */
  readonly jackpot: { readonly mode: 'fixed'; readonly bps: number } | { readonly mode: 'pool' }
}

export interface PatternHit {
  readonly ballId: number
  readonly pattern: PatternName
  readonly bps: number
}

export interface BallScore {
  readonly ballId: number
  readonly pocket: number
  /** Landed during a storm (paid with storm values, patterns checked). */
  readonly inStorm: boolean
  /** Storm state right after this landing (it may have started or ended the storm). */
  readonly stormAfter: boolean
  readonly baseBps: number
  readonly bonusBps: number
  readonly patternBps: number
  readonly totalBps: number
}

export interface RoundScore {
  /** One entry per landed ball, in landing order. */
  readonly balls: readonly BallScore[]
  readonly patterns: readonly PatternHit[]
  readonly totalBps: number
  /** Storms started this round. */
  readonly storms: number
  readonly jackpots: number
  readonly finalState: StormState
}

const toBps = (x: number, what: string): number => {
  const bps = Math.round(x * BPS)
  if (!Number.isSafeInteger(bps) || bps < 0) throw new RangeError(`${what} must be a non-negative multiplier (got ${x})`)
  return bps
}

/** Pay rules from the Godot settings; on-chain jackpot fixed at `jackpotX` × stake by default. */
export function payRulesFor(config: MachineConfigV2, jackpotX = JACKPOT_X_PROVISIONAL): PayRules {
  const { layout } = config
  const s = layout.settings
  return {
    storm: { hoardPocket: layout.hoardPocket, hitsForStorm: s.hoard_hits_for_storm, stormMarbles: s.storm_marbles },
    calmHoardBps: toBps(s.hoard_payout_x, 'hoard_payout_x'),
    stormPocketBps: s.storm_pocket_values.map((v, i) => toBps(v * s.storm_payout, `storm pocket ${i}`)),
    bonusPointBps: toBps(0.5, 'bonus'),
    patternBps: {
      twinDragons: toBps(s.twin_dragons_x, 'twin_dragons_x'),
      mirror: toBps(s.mirror_x, 'mirror_x'),
      wings: toBps(s.wings_x, 'wings_x'),
      staircase: toBps(s.staircase_x, 'staircase_x'),
      fullMoon: toBps(s.full_moon_x, 'full_moon_x'),
    },
    jackpot: { mode: 'fixed', bps: toBps(jackpotX, 'jackpotX') },
  }
}

/** Pattern bookkeeping for the current storm (reset when a storm starts). */
interface StormHits {
  hits: number[]
  lit: Set<number>
  wingsPaid: boolean
  moonPaid: boolean
}

const freshHits = (): StormHits => ({ hits: [], lit: new Set(), wingsPaid: false, moonPaid: false })

/** main.gd `storm_pocket`: patterns completed by this storm landing. */
function stormPatterns(pocket: number, h: StormHits, rules: PayRules, pockets: number): { pattern: PatternName; bps: number }[] {
  h.hits.push(pocket)
  h.lit.add(pocket)
  const n = h.hits.length
  const at = (back: number) => h.hits[n - 1 - back]
  const hoard = rules.storm.hoardPocket
  if (n >= 3 && at(0) === hoard && at(1) === hoard && at(2) === hoard) {
    h.hits = []
    return [{ pattern: 'jackpot', bps: rules.jackpot.mode === 'fixed' ? rules.jackpot.bps : 0 }]
  }
  const out: { pattern: PatternName; bps: number }[] = []
  const p = rules.patternBps
  if (n >= 2) {
    if (at(1) === at(0)) out.push({ pattern: 'twinDragons', bps: p.twinDragons })
    else if (at(1) + at(0) === pockets - 1) out.push({ pattern: 'mirror', bps: p.mirror })
  }
  if (n >= 3) {
    const [a, m, last] = [at(2), at(1), at(0)]
    if ((m - a === 1 && last - m === 1) || (a - m === 1 && m - last === 1)) out.push({ pattern: 'staircase', bps: p.staircase })
  }
  if (!h.wingsPaid && h.lit.has(0) && h.lit.has(pockets - 1)) {
    h.wingsPaid = true
    out.push({ pattern: 'wings', bps: p.wings })
  }
  if (!h.moonPaid && h.lit.size >= pockets) {
    h.moonPaid = true
    out.push({ pattern: 'fullMoon', bps: p.fullMoon })
  }
  return out
}

/** Scores landings one at a time (the arcade); `scoreRound` runs it over a finished round. */
export interface Scorer {
  /** Scores one landed marble (lost marbles are not landings: don't pass them). */
  land(ballId: number, record: BallRecord): { readonly ball: BallScore; readonly patterns: readonly PatternHit[] }
  readonly state: StormState
  readonly totalBps: number
  readonly storms: number
  readonly jackpots: number
}

export function createScorer(rules: PayRules): Scorer {
  const pockets = rules.stormPocketBps.length
  const hoard = rules.storm.hoardPocket
  let state: StormState = CALM
  let stormHits = freshHits()
  let totalBps = 0
  let storms = 0
  let jackpots = 0
  return {
    land(ballId, record) {
      const { pocket } = record
      if (!Number.isInteger(pocket) || pocket < 0 || pocket >= pockets) throw new RangeError(`not a pocket: ${pocket}`)
      const inStorm = state.storm
      let baseBps = inStorm ? rules.stormPocketBps[pocket] : pocket === hoard ? rules.calmHoardBps : 0
      if (pocket === hoard && (record.flags & FLAG_BLESSED) !== 0) baseBps *= 2
      const bonusBps = baseBps > 0 ? record.bonus * rules.bonusPointBps : 0

      const patterns: PatternHit[] = []
      let patternBps = 0
      if (inStorm) {
        for (const hit of stormPatterns(pocket, stormHits, rules, pockets)) {
          patterns.push({ ballId, ...hit })
          patternBps += hit.bps
          if (hit.pattern === 'jackpot') jackpots++
        }
      }

      const next = afterLanding(state, pocket, rules.storm)
      if (next.storm && !state.storm) {
        storms++
        stormHits = freshHits()
      }
      state = next

      const ballTotal = baseBps + bonusBps + patternBps
      totalBps += ballTotal
      const ball = { ballId, pocket, inStorm, stormAfter: state.storm, baseBps, bonusBps, patternBps, totalBps: ballTotal }
      return { ball, patterns }
    },
    get state() {
      return state
    },
    get totalBps() {
      return totalBps
    },
    get storms() {
      return storms
    },
    get jackpots() {
      return jackpots
    },
  }
}

export function scoreRound(
  result: { readonly balls: readonly BallRecord[]; readonly landingOrder: readonly number[] },
  rules: PayRules,
): RoundScore {
  const scorer = createScorer(rules)
  const balls: BallScore[] = []
  const patterns: PatternHit[] = []
  for (const ballId of result.landingOrder) {
    const record = result.balls[ballId]
    if (!record || record.pocket < 0) continue
    const scored = scorer.land(ballId, record)
    balls.push(scored.ball)
    patterns.push(...scored.patterns)
  }
  return {
    balls,
    patterns,
    totalBps: scorer.totalBps,
    storms: scorer.storms,
    jackpots: scorer.jackpots,
    finalState: scorer.state,
  }
}

/** Round payout in MIST: bet × totalBps / (ballCount × 10 000), rounded down (as the contract pays). */
export function payoutFor(betMist: bigint, totalBps: number, ballCount: number): bigint {
  if (!Number.isSafeInteger(totalBps) || totalBps < 0) throw new RangeError(`totalBps must be a non-negative integer (got ${totalBps})`)
  if (!Number.isInteger(ballCount) || ballCount < 1) throw new RangeError(`ballCount must be ≥ 1 (got ${ballCount})`)
  return (betMist * BigInt(totalBps)) / (BigInt(ballCount) * BigInt(BPS))
}
