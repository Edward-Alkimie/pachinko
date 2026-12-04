import { beforeAll, describe, expect, it } from 'vitest'
import { DEFAULT_CONFIG } from '../src/config'
import { hashRoundResult } from '../src/hash'
import { initPhysics, runRound, type RoundResult } from '../src/runRound'
import { parseSeed } from '../src/seed'

const SEED_A = parseSeed('000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f')
const SEED_B = parseSeed('ff'.repeat(32))
const { board, timing, pockets } = DEFAULT_CONFIG

let a: RoundResult
let aAgain: RoundResult
let b: RoundResult

beforeAll(async () => {
  await initPhysics()
  a = runRound(SEED_A, 1n, DEFAULT_CONFIG, { recordEvery: 2 })
  aAgain = runRound(SEED_A, 1n, DEFAULT_CONFIG, { recordEvery: 2 })
  b = runRound(SEED_B, 1n, DEFAULT_CONFIG)
}, 60_000)

describe('runRound (machine pachinko-v0.3.0)', () => {
  it('returns one outcome per ball, each a pocket id or -1', () => {
    expect(a.outcomes).toHaveLength(timing.ballsPerRound)
    for (const o of a.outcomes) {
      expect(o === -1 || pockets.some((p) => p.id === o)).toBe(true)
    }
  })

  it('is deterministic: same seed and round give identical outcomes, landing ticks, hash and frames', () => {
    expect(aAgain.outcomes).toEqual(a.outcomes)
    expect(aAgain.landedAtTick).toEqual(a.landedAtTick)
    expect(aAgain.resultHash).toBe(a.resultHash)
    expect(aAgain.frames).toEqual(a.frames)
  })

  it('gives a different result for a different seed', () => {
    expect(b.outcomes).not.toEqual(a.outcomes)
  })

  it('lands every ball before maxTicks', () => {
    for (const r of [a, b]) {
      expect(r.outcomes).not.toContain(-1)
      expect(r.endTick).toBeLessThan(timing.maxTicks)
    }
  })

  it('never lands a ball before it is launched', () => {
    a.landedAtTick.forEach((t, ballId) => {
      expect(t).toBeGreaterThan(ballId * timing.launchIntervalTicks)
    })
  })

  it('reports the hash of its own outcomes (version included)', () => {
    expect(a.resultHash).toBe(
      hashRoundResult({ version: DEFAULT_CONFIG.version, seed: SEED_A, roundId: 1n, outcomes: a.outcomes }),
    )
  })

  it('keeps every recorded ball inside the board (nothing tunnels through a wall)', () => {
    expect(a.frames.length).toBeGreaterThan(0)
    for (const f of a.frames) {
      for (const ball of f.balls) {
        expect(ball.x).toBeGreaterThan(0)
        expect(ball.x).toBeLessThan(board.width)
        expect(ball.y).toBeGreaterThan(0)
        expect(ball.y).toBeLessThan(board.height)
      }
    }
  })

  it('records a frame every `recordEvery` ticks, and none when not asked', () => {
    expect(a.frames[1].tick - a.frames[0].tick).toBe(2)
    expect(b.frames).toEqual([])
  })

  it('matches the golden result (cross-platform fixture: must match in every browser, replay and verifier)', () => {
    expect({ hash: a.resultHash, endTick: a.endTick }).toMatchInlineSnapshot(`
      {
        "endTick": 2137,
        "hash": "c006a20ae2ed7d4384632e8cd2d140822bb1090561f30f38e2f131ec661a3da6",
      }
    `)
  })

  it('times out stuck balls as -1 when maxTicks is too short', () => {
    const lastLaunch = (timing.ballsPerRound - 1) * timing.launchIntervalTicks
    const short = { ...DEFAULT_CONFIG, timing: { ...timing, maxTicks: lastLaunch + 1 } }
    const r = runRound(SEED_A, 1n, short)
    expect(r.outcomes).toContain(-1)
    expect(r.endTick).toBe(lastLaunch + 1)
  })
})

describe('runRound health over many seeds (Sakura check: 40 seeds × 2 runs)', () => {
  it('never diverges, never loses a ball, and every pocket gets balls', () => {
    const perPocket = new Array(pockets.length).fill(0)
    for (let i = 0; i < 40; i++) {
      const seed = parseSeed(((0x9e3779b1 * (i + 1)) >>> 0).toString(16).padStart(8, '0').repeat(8))
      const first = runRound(seed, BigInt(i + 1), DEFAULT_CONFIG)
      const second = runRound(seed, BigInt(i + 1), DEFAULT_CONFIG)
      expect(second.resultHash, `seed ${i}`).toBe(first.resultHash)
      expect(first.outcomes, `seed ${i}: lost balls`).not.toContain(-1)
      for (const o of first.outcomes) perPocket[o]++
    }
    expect(perPocket.every((n) => n > 0), `balls per pocket ${perPocket.join(' ')}`).toBe(true)
  }, 300_000)
})

describe('initPhysics', () => {
  it('can be called again safely', async () => {
    await expect(initPhysics()).resolves.toBeUndefined()
  })
})
