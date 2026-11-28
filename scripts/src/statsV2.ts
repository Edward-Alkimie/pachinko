/**
 * `npm run stats:v2 -w scripts -- [--seeds N] [--balls N] [--max-ticks N] [--jackpot-x N] [--restitution max|min|average|multiply|sum] [--friction ...]`
 *
 * Runs Lantern Falls (physics v2) rounds over N deterministic seeds and prints where the marbles
 * land, how many are lost and why, how long a round takes, the bonuses collected, and what the rounds
 * pay with `scoreRound` (return to player, best / worst round, storms, patterns, jackpots).
 * Used to tune physics v2 against the Godot target (HOARD ≈ 5–8 %, other pockets about even)
 * and the payout table against a house edge.
 */
import { createHash } from 'node:crypto'
import {
  BPS,
  JACKPOT_X_PROVISIONAL,
  LANTERN_FALLS_CONFIG,
  initPhysics,
  payRulesFor,
  runRoundV2,
  scoreRound,
  type CombineRule,
  type MachineConfigV2,
  type PatternName,
  type PayRules,
  type RoundResultV2,
} from '@pachinko/physics'

export interface Stats {
  readonly rounds: number
  readonly balls: number
  /** Share of landed marbles per pocket. */
  readonly pocketShare: readonly number[]
  /** Lost marbles by reason. */
  readonly lost: Readonly<Record<string, number>>
  readonly avgEndSeconds: number
  readonly maxEndSeconds: number
  readonly avgBonusPerBall: number
  readonly blessedShare: number
  readonly jumpedShare: number
  /** Average round payout ÷ bet (return to player; 1 = break-even for the player). */
  readonly rtp: number
  /** Best and worst round, as payout ÷ bet. */
  readonly bestRound: number
  readonly worstRound: number
  readonly stormsPerRound: number
  readonly jackpotsPerRound: number
  readonly patternsPerRound: Readonly<Record<PatternName, number>>
}

const PATTERNS: readonly PatternName[] = ['twinDragons', 'mirror', 'staircase', 'wings', 'fullMoon', 'jackpot']

/** Seed i = SHA-256("lantern-falls-stats:" + i): fixed, so runs are comparable. */
export function statsSeed(i: number): Uint8Array {
  return new Uint8Array(createHash('sha256').update(`lantern-falls-stats:${i}`).digest())
}

export function summarise(
  results: readonly RoundResultV2[],
  config: MachineConfigV2,
  rules: PayRules = payRulesFor(config),
): Stats {
  const pockets = new Array<number>(config.layout.sensors.pockets.length).fill(0)
  const lost: Record<string, number> = {}
  let balls = 0
  let bonus = 0
  let blessed = 0
  let jumped = 0
  for (const r of results) {
    for (const b of r.balls) {
      balls++
      bonus += b.bonus
      if (b.flags & 1) blessed++
      if (b.flags & 2) jumped++
      if (b.pocket >= 0) pockets[b.pocket]++
    }
    for (const l of r.losses) lost[l.reason] = (lost[l.reason] ?? 0) + 1
  }
  const scores = results.map((r) => scoreRound(r, rules))
  const multiples = scores.map((sc, i) => sc.totalBps / (Math.max(1, results[i].balls.length) * BPS))
  const per = (n: number) => n / Math.max(1, results.length)
  const patternsPerRound = Object.fromEntries(
    PATTERNS.map((name) => [name, per(scores.reduce((a, sc) => a + sc.patterns.filter((p) => p.pattern === name).length, 0))]),
  ) as Record<PatternName, number>
  const landed = pockets.reduce((a, b) => a + b, 0)
  const ends = results.map((r) => r.endTick / config.timing.tickHz)
  return {
    rounds: results.length,
    balls,
    pocketShare: pockets.map((n) => n / Math.max(1, landed)),
    lost,
    avgEndSeconds: ends.reduce((a, b) => a + b, 0) / Math.max(1, ends.length),
    maxEndSeconds: Math.max(0, ...ends),
    avgBonusPerBall: bonus / Math.max(1, balls),
    blessedShare: blessed / Math.max(1, balls),
    jumpedShare: jumped / Math.max(1, balls),
    rtp: per(multiples.reduce((a, b) => a + b, 0)),
    bestRound: Math.max(0, ...multiples),
    worstRound: multiples.length > 0 ? Math.min(...multiples) : 0,
    stormsPerRound: per(scores.reduce((a, sc) => a + sc.storms, 0)),
    jackpotsPerRound: per(scores.reduce((a, sc) => a + sc.jackpots, 0)),
    patternsPerRound,
  }
}

export function runStats(seeds: number, config: MachineConfigV2, rules: PayRules = payRulesFor(config)): Stats {
  const results: RoundResultV2[] = []
  for (let i = 0; i < seeds; i++) results.push(runRoundV2(statsSeed(i), BigInt(i + 1), config))
  return summarise(results, config, rules)
}

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`)
  return i < 0 ? undefined : process.argv[i + 1]
}

const RULES: readonly CombineRule[] = ['average', 'min', 'multiply', 'max', 'sum']

function combineArg(name: string, fallback: CombineRule): CombineRule {
  const v = arg(name) ?? fallback
  if (!(RULES as readonly string[]).includes(v)) throw new Error(`--${name} must be one of ${RULES.join(', ')}`)
  return v as CombineRule
}

async function main(): Promise<void> {
  await initPhysics()
  const base = LANTERN_FALLS_CONFIG
  const config: MachineConfigV2 = {
    ...base,
    timing: {
      ...base.timing,
      ballsPerRound: Number(arg('balls') ?? base.timing.ballsPerRound),
      maxTicks: Number(arg('max-ticks') ?? base.timing.maxTicks),
    },
    combine: {
      restitution: combineArg('restitution', base.combine.restitution),
      friction: combineArg('friction', base.combine.friction),
    },
  }
  const seeds = Number(arg('seeds') ?? 20)
  const started = Date.now()
  const jackpotX = Number(arg('jackpot-x') ?? JACKPOT_X_PROVISIONAL)
  const s = runStats(seeds, config, payRulesFor(config, jackpotX))
  const pct = (x: number) => `${(100 * x).toFixed(1)}%`
  console.log(
    `${s.rounds} rounds × ${config.timing.ballsPerRound} balls, combine ${JSON.stringify(config.combine)}, ` +
      `${((Date.now() - started) / 1000).toFixed(1)} s`,
  )
  console.log(`pockets  ${config.layout.pocketNames.map((n, i) => `${n}: ${pct(s.pocketShare[i])}`).join('  ')}`)
  console.log(`lost     ${JSON.stringify(s.lost)} of ${s.balls}`)
  console.log(`round    avg ${s.avgEndSeconds.toFixed(1)} s, max ${s.maxEndSeconds.toFixed(1)} s (simulated)`)
  console.log(`bonuses  ${s.avgBonusPerBall.toFixed(2)} points/ball, portal ${pct(s.blessedShare)}, sky jump ${pct(s.jumpedShare)}`)
  console.log(
    `payout   RTP ${pct(s.rtp)} (jackpot ${jackpotX}×), best round ${s.bestRound.toFixed(2)}× bet, ` +
      `worst ${s.worstRound.toFixed(2)}× bet`,
  )
  console.log(
    `storms   ${s.stormsPerRound.toFixed(2)}/round; patterns/round ` +
      PATTERNS.map((p) => `${p} ${s.patternsPerRound[p].toFixed(2)}`).join(', '),
  )
}

if (process.argv[1]?.endsWith('statsV2.ts')) await main()
