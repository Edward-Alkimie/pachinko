/**
 * Replay by version: every round records the physics version it was played with, so checking it
 * means running *that* version's engine, never "the current one". Verify (frontend), the replay
 * CLI and /verify (physics-service) all go through here.
 *
 *   engineFor(version)            → 'v1' | 'v2' | null
 *   replayRound(seed, id, version) → Replay (hash, end tick, one record per ball, v2 score)
 *   diffBalls(replay, claimed)     → the balls where claimed pockets differ (v1 outcomes)
 *   diffRecords(replay, claimed)   → the balls where any field of a claimed v2 record differs
 *   selfTest()                     → re-runs GOLDEN_ROUNDS: does this machine (browser) compute
 *                                    the same results as everyone else?
 *
 * A released version is never edited: new physics, layout or config = a new version + engine
 * entry + golden round, so old rounds keep verifying.
 */
import { DEFAULT_CONFIG } from './config'
import { runRound } from './runRound'
import { parseSeed } from './seed'
import { LANTERN_FALLS_CONFIG } from './v2/configV2'
import { NEVER_LANDED, type BallRecord } from './v2/hashV2'
import { runRoundV2 } from './v2/runRoundV2'
import { BPS, payRulesFor, scoreRound } from './v2/score'

export type Engine = 'v1' | 'v2'

const ENGINES: Readonly<Record<string, Engine>> = Object.freeze({
  [DEFAULT_CONFIG.version]: 'v1',
  [LANTERN_FALLS_CONFIG.version]: 'v2',
})

/** One ball of a replay, the same shape for every engine. */
export interface ReplayBall {
  readonly ballId: number
  /** Pocket index; −1 = never landed (lost / round ended). */
  readonly pocket: number
  /** Tick it landed; −1 = never. */
  readonly landedTick: number
  /** v2 bonus points (rune, sky jump, portal); 0 in v1. */
  readonly bonus: number
  /** v2 FLAG_BLESSED | FLAG_JUMPED; 0 in v1. */
  readonly flags: number
}

/** A v2 round's score with the on-chain rules (provisional jackpot until step 4a). */
export interface ReplayScore {
  readonly landed: number
  readonly totalBps: number
  /** Winnings as a multiple of the bet. */
  readonly winMultiple: number
  readonly storms: number
  readonly jackpots: number
  readonly patterns: number
}

export interface Replay {
  readonly version: string
  readonly engine: Engine
  readonly endTick: number
  readonly resultHash: string
  /** In ball-id order. */
  readonly balls: readonly ReplayBall[]
  /** v2 only (v1 is paid by the House multipliers, see the contract). */
  readonly score: ReplayScore | null
}

export interface BallDiff {
  readonly ballId: number
  /** null = the replay has no such ball. */
  readonly replay: number | null
  /** null = the claim has no such ball. */
  readonly claimed: number | null
}

/** A ball whose claimed v2 record differs from the replay (null = no such ball on that side). */
export interface RecordDiff {
  readonly ballId: number
  readonly replay: ReplayBall | null
  readonly claimed: BallRecord | null
}

export interface GoldenRound {
  readonly version: string
  readonly seedHex: string
  readonly roundId: bigint
  readonly endTick: number
  readonly resultHash: string
}

/** One reference round per version; the same values as the physics golden tests. */
export const GOLDEN_ROUNDS: readonly GoldenRound[] = Object.freeze([
  {
    version: DEFAULT_CONFIG.version,
    seedHex: '000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f',
    roundId: 1n,
    endTick: 1422,
    resultHash: '06e86fe4ce78394b27ef1d942c164292ce763d94aa54ca20f82ccdb24b818151',
  },
  {
    version: LANTERN_FALLS_CONFIG.version,
    seedHex: '000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f',
    roundId: 1n,
    endTick: 24109,
    resultHash: '26585731fdf7e945958d410c05e4b5e189bb4426ae1912703c67dd1fc640df9c',
  },
])

export interface SelfTestResult {
  readonly version: string
  readonly ok: boolean
  readonly expected: string
  readonly got: string
  readonly ms: number
}

/** The engine that replays `version`, or null if this build cannot replay it. */
export function engineFor(version: string): Engine | null {
  // hasOwnProperty, not `in`: "constructor" or "toString" must not count as a version.
  return Object.prototype.hasOwnProperty.call(ENGINES, version) ? ENGINES[version] : null
}

/**
 * Re-runs one round with the engine of `version`. Requires `await initPhysics()` first.
 * Throws a RangeError for a version this build does not know.
 */
export function replayRound(seed: Uint8Array, roundId: bigint, version: string): Replay {
  const engine = engineFor(version)
  if (engine === 'v1') {
    const r = runRound(seed, roundId, DEFAULT_CONFIG)
    return {
      version,
      engine,
      endTick: r.endTick,
      resultHash: r.resultHash,
      balls: r.outcomes.map((pocket, ballId) => ({ ballId, pocket, landedTick: r.landedAtTick[ballId], bonus: 0, flags: 0 })),
      score: null,
    }
  }
  if (engine === 'v2') {
    const r = runRoundV2(seed, roundId, LANTERN_FALLS_CONFIG)
    const s = scoreRound(r, payRulesFor(LANTERN_FALLS_CONFIG))
    return {
      version,
      engine,
      endTick: r.endTick,
      resultHash: r.resultHash,
      balls: r.balls.map((b, ballId) => ({
        ballId,
        pocket: b.pocket,
        landedTick: b.landedTick === NEVER_LANDED ? -1 : b.landedTick,
        bonus: b.bonus,
        flags: b.flags,
      })),
      score: {
        landed: s.balls.length,
        totalBps: s.totalBps,
        winMultiple: s.totalBps / (r.balls.length * BPS),
        storms: s.storms,
        jackpots: s.jackpots,
        patterns: s.patterns.length,
      },
    }
  }
  throw new RangeError(`physics ${version} is not one this build can replay (known: ${Object.keys(ENGINES).join(', ')})`)
}

/** Balls where `claimed` (e.g. the operator's submitted pockets) differs from `replay`, in ball-id order. */
export function diffBalls(replay: readonly number[], claimed: readonly number[]): BallDiff[] {
  const diffs: BallDiff[] = []
  for (let ballId = 0; ballId < Math.max(replay.length, claimed.length); ballId++) {
    const r = ballId < replay.length ? replay[ballId] : null
    const c = ballId < claimed.length ? claimed[ballId] : null
    if (r !== c) diffs.push({ ballId, replay: r, claimed: c })
  }
  return diffs
}

/** Same ball: pocket, bonus and flags, and the landing tick unless both are lost. */
function sameRecord(r: ReplayBall, c: BallRecord): boolean {
  if (r.pocket !== c.pocket || r.bonus !== c.bonus || r.flags !== c.flags) return false
  return r.pocket < 0 || r.landedTick === c.landedTick
}

/** Balls where a claimed v2 record (e.g. the operator's submission) differs from `replay`, in ball-id order. */
export function diffRecords(replay: readonly ReplayBall[], claimed: readonly BallRecord[]): RecordDiff[] {
  const diffs: RecordDiff[] = []
  for (let ballId = 0; ballId < Math.max(replay.length, claimed.length); ballId++) {
    const r = replay[ballId] ?? null
    const c = claimed[ballId] ?? null
    if (r === null || c === null || !sameRecord(r, c)) diffs.push({ ballId, replay: r, claimed: c })
  }
  return diffs
}

/** Re-runs every golden round. All ok = this machine computes what every other machine does. */
export function selfTest(now: () => number = () => performance.now()): SelfTestResult[] {
  return GOLDEN_ROUNDS.map((g) => {
    const start = now()
    const got = replayRound(parseSeed(g.seedHex), g.roundId, g.version).resultHash
    return { version: g.version, ok: got === g.resultHash, expected: g.resultHash, got, ms: Math.round(now() - start) }
  })
}
