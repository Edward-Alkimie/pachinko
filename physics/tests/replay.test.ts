import { beforeAll, describe, expect, it } from 'vitest'
import {
  DEFAULT_CONFIG,
  GOLDEN_ROUNDS,
  LANTERN_FALLS_CONFIG,
  diffBalls,
  diffRecords,
  engineFor,
  initPhysics,
  parseSeed,
  replayRound,
  runRound,
  selfTest,
} from '../src/index'

const SEED_A = parseSeed('000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f')

beforeAll(async () => {
  await initPhysics()
})

describe('engineFor (every physics version stays replayable)', () => {
  it('maps each released version to its engine and nothing else', () => {
    expect(engineFor(DEFAULT_CONFIG.version)).toBe('v1')
    expect(engineFor(LANTERN_FALLS_CONFIG.version)).toBe('v2')
    expect(engineFor('pachinko-v9')).toBeNull()
    expect(engineFor('')).toBeNull()
  })
})

describe('replayRound', () => {
  it('replays a v1 round exactly as runRound does', () => {
    const replay = replayRound(SEED_A, 1n, DEFAULT_CONFIG.version)
    const direct = runRound(SEED_A, 1n, DEFAULT_CONFIG)
    expect(replay.engine).toBe('v1')
    expect(replay.version).toBe(DEFAULT_CONFIG.version)
    expect(replay.resultHash).toBe(direct.resultHash)
    expect(replay.endTick).toBe(direct.endTick)
    expect(replay.balls.map((b) => b.pocket)).toEqual(direct.outcomes)
    expect(replay.balls.map((b) => b.landedTick)).toEqual(direct.landedAtTick)
    expect(replay.balls.every((b, i) => b.ballId === i && b.bonus === 0 && b.flags === 0)).toBe(true)
    expect(replay.score).toBeNull()
  })

  it('replays a v2 round to the golden result, with its score', () => {
    const golden = GOLDEN_ROUNDS.find((g) => g.version === LANTERN_FALLS_CONFIG.version)!
    const replay = replayRound(parseSeed(golden.seedHex), golden.roundId, golden.version)
    expect(replay.engine).toBe('v2')
    expect([replay.resultHash, replay.endTick]).toEqual([golden.resultHash, golden.endTick])
    expect(replay.balls).toHaveLength(LANTERN_FALLS_CONFIG.timing.ballsPerRound)
    // A lost ball reads like v1: pocket -1, landed tick -1.
    for (const b of replay.balls) expect(b.pocket < 0).toBe(b.landedTick === -1)
    expect(replay.score).not.toBeNull()
    expect(replay.score!.landed).toBe(replay.balls.filter((b) => b.pocket >= 0).length)
    expect(replay.score!.winMultiple).toBeCloseTo(replay.score!.totalBps / (100 * 10_000))
  })

  it('refuses a version it does not know instead of guessing', () => {
    expect(() => replayRound(SEED_A, 1n, 'pachinko-v9')).toThrow(/pachinko-v9/)
  })
})

describe('diffBalls', () => {
  it('lists each ball where the claim differs from the replay', () => {
    expect(diffBalls([0, 1, 2, -1], [0, 1, 2, -1])).toEqual([])
    expect(diffBalls([0, 1, 2, -1], [0, 4, 2, 3])).toEqual([
      { ballId: 1, replay: 1, claimed: 4 },
      { ballId: 3, replay: -1, claimed: 3 },
    ])
  })

  it('counts missing or extra balls as differences', () => {
    expect(diffBalls([0, 1], [0])).toEqual([{ ballId: 1, replay: 1, claimed: null }])
    expect(diffBalls([0], [0, 5])).toEqual([{ ballId: 1, replay: null, claimed: 5 }])
  })
})

describe('diffRecords (v2: every field of every ball)', () => {
  const NEVER = 0xffffffff
  const replay = [
    { ballId: 0, pocket: 3, landedTick: 100, bonus: 2, flags: 1 },
    { ballId: 1, pocket: -1, landedTick: -1, bonus: 0, flags: 0 },
  ]
  it('matches a lost ball whatever the tick encoding (−1 in a replay, 0xFFFFFFFF on chain)', () => {
    const claimed = [
      { pocket: 3, bonus: 2, flags: 1, landedTick: 100 },
      { pocket: -1, bonus: 0, flags: 0, landedTick: NEVER },
    ]
    expect(diffRecords(replay, claimed)).toEqual([])
  })

  it('lists a ball when any field differs, and missing balls', () => {
    const claimed = [{ pocket: 3, bonus: 9, flags: 1, landedTick: 100 }]
    expect(diffRecords(replay, claimed)).toEqual([
      { ballId: 0, replay: replay[0], claimed: claimed[0] },
      { ballId: 1, replay: replay[1], claimed: null },
    ])
  })
})

describe('selfTest (the determinism check a browser can run)', () => {
  it('has a golden round for every engine and passes them all here', () => {
    expect(new Set(GOLDEN_ROUNDS.map((g) => engineFor(g.version)))).toEqual(new Set(['v1', 'v2']))
    const results = selfTest()
    expect(results).toHaveLength(GOLDEN_ROUNDS.length)
    for (const r of results) expect(r, r.version).toMatchObject({ ok: true, got: r.expected })
  })
})
