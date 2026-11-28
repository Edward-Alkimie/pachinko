/**
 * verifyV2.ts: POST /verify for Lantern Falls (physics v2) rounds: per-ball records, every field
 * compared. Uses the physics v2 golden fixture (seed 000102…1f, round 1).
 */
import { GOLDEN_ROUNDS, LANTERN_FALLS_CONFIG, NEVER_LANDED, initPhysics, parseSeed, runRoundV2, type BallRecord } from '@pachinko/physics'
import { beforeAll, describe, expect, it } from 'vitest'
import { parseVerifyV2Request, verifyRoundV2 } from '../src/verifyV2'

const GOLDEN = GOLDEN_ROUNDS.find((g) => g.version === LANTERN_FALLS_CONFIG.version)!
const BALLS = LANTERN_FALLS_CONFIG.timing.ballsPerRound
let golden: BallRecord[] = []

beforeAll(async () => {
  await initPhysics()
  golden = [...runRoundV2(parseSeed(GOLDEN.seedHex), 1n, LANTERN_FALLS_CONFIG).balls]
}, 60_000)

function body(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { seed: GOLDEN.seedHex, roundId: '1', configVersion: GOLDEN.version, balls: golden, ...overrides }
}

describe('parseVerifyV2Request', () => {
  it('accepts a valid request', () => {
    const parsed = parseVerifyV2Request(body({ seed: '0x' + GOLDEN.seedHex.toUpperCase() }))
    expect(parsed).toEqual({ ok: true, value: { seedHex: GOLDEN.seedHex, roundId: 1n, balls: golden } })
  })

  // it.each rows are built before beforeAll runs, so they use fixed filler records, not the golden ones.
  const filler = Array.from({ length: BALLS - 1 }, () => ({ pocket: 3, bonus: 0, flags: 0, landedTick: 1 }))
  const withBall = (ball: unknown) => body({ balls: [ball, ...filler] })
  it.each([
    ['not an object', null, /JSON object/],
    ['bad seed', body({ seed: 'xyz' }), /seed/],
    ['balls not an array', body({ balls: 'abc' }), /balls/],
    ['wrong number of balls', body({ balls: filler }), new RegExp(`${BALLS}`)],
    ['ball not an object', withBall(3), /balls\[0\]/],
    ['pocket out of range', withBall({ pocket: 7, bonus: 0, flags: 0, landedTick: 5 }), /balls\[0\]\.pocket/],
    ['bonus out of range', withBall({ pocket: 3, bonus: 256, flags: 0, landedTick: 5 }), /balls\[0\]\.bonus/],
    ['unknown flag', withBall({ pocket: 3, bonus: 0, flags: 4, landedTick: 5 }), /balls\[0\]\.flags/],
    ['lost ball with a tick', withBall({ pocket: -1, bonus: 0, flags: 0, landedTick: 5 }), /balls\[0\]/],
    ['landed ball without a tick', withBall({ pocket: 3, bonus: 0, flags: 0, landedTick: NEVER_LANDED }), /balls\[0\]/],
  ])('rejects %s', (_name, input, message) => {
    const parsed = parseVerifyV2Request(input)
    expect(parsed.ok).toBe(false)
    if (!parsed.ok) expect(parsed.error).toMatch(message)
  })
})

describe('verifyRoundV2', () => {
  it('confirms the honest records with the golden hash', () => {
    const result = verifyRoundV2({ seedHex: GOLDEN.seedHex, roundId: 1n, balls: golden })
    expect(result).toMatchObject({ ok: true, configVersion: GOLDEN.version, resultHash: GOLDEN.resultHash, mismatches: [] })
    expect(result.serverBalls).toEqual(golden)
  }, 30_000)

  it('names each ball where any field differs', () => {
    const forged = golden.map((b, i) => (i === 4 ? { ...b, bonus: b.bonus + 1 } : b))
    const result = verifyRoundV2({ seedHex: GOLDEN.seedHex, roundId: 1n, balls: forged })
    expect(result.ok).toBe(false)
    expect(result.mismatches).toEqual([{ ballId: 4, client: forged[4], server: golden[4] }])
  }, 30_000)
})
