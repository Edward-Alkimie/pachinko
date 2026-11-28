/**
 * Replay CLI logic: argument parsing and the printed report.
 * cli.ts only wires these to process.argv / stdout.
 */
import { DEFAULT_CONFIG, GOLDEN_ROUNDS, LANTERN_FALLS_CONFIG, initPhysics } from '@pachinko/physics'
import { beforeAll, describe, expect, it } from 'vitest'
import { parseReplayArgs, replayReport } from '../src/replay'

const GOLDEN_SEED = Array.from({ length: 32 }, (_, i) => i.toString(16).padStart(2, '0')).join('')
const GOLDEN_HASH = '06e86fe4ce78394b27ef1d942c164292ce763d94aa54ca20f82ccdb24b818151'

beforeAll(() => initPhysics())

describe('parseReplayArgs', () => {
  it('takes a seed and defaults the round to 1', () => {
    expect(parseReplayArgs([GOLDEN_SEED])).toEqual({ ok: true, value: { seedHex: GOLDEN_SEED, roundId: 1n, version: DEFAULT_CONFIG.version } })
  })

  it('accepts 0x seeds and an explicit round id', () => {
    expect(parseReplayArgs(['0x' + GOLDEN_SEED, '42'])).toEqual({
      ok: true,
      value: { seedHex: GOLDEN_SEED, roundId: 42n, version: DEFAULT_CONFIG.version },
    })
  })

  it('picks the physics with --physics: a version, or v1 / v2 for short', () => {
    const v2 = LANTERN_FALLS_CONFIG.version
    expect(parseReplayArgs([GOLDEN_SEED, '7', '--physics', v2])).toEqual({ ok: true, value: { seedHex: GOLDEN_SEED, roundId: 7n, version: v2 } })
    expect(parseReplayArgs(['--physics', 'v2', GOLDEN_SEED])).toEqual({ ok: true, value: { seedHex: GOLDEN_SEED, roundId: 1n, version: v2 } })
    expect(parseReplayArgs([GOLDEN_SEED, '--physics', 'v1'])).toMatchObject({ ok: true, value: { version: DEFAULT_CONFIG.version } })
  })

  it.each([
    ['no arguments', [], /Usage/],
    ['an unknown physics version', [GOLDEN_SEED, '--physics', 'pachinko-v9'], /pachinko-v9/],
    ['--physics without a value', [GOLDEN_SEED, '--physics'], /Usage/],
    ['bad seed', ['xyz'], /seed/],
    ['bad round id', [GOLDEN_SEED, 'abc'], /roundId/],
    ['too many arguments', [GOLDEN_SEED, '1', 'extra'], /Usage/],
  ])('rejects %s', (_name, argv, message) => {
    const parsed = parseReplayArgs(argv)
    expect(parsed.ok).toBe(false)
    if (!parsed.ok) expect(parsed.error).toMatch(message)
  })
})

describe('replayReport', () => {
  it('prints the golden fixture: end tick, hash, outcomes and pocket tally', () => {
    const report = replayReport(GOLDEN_SEED, 1n, DEFAULT_CONFIG.version)
    expect(report).toContain(`config     ${DEFAULT_CONFIG.version}`)
    expect(report).toContain('endTick    1422')
    expect(report).toContain(`resultHash ${GOLDEN_HASH}`)
    expect(report).toMatch(/landed     100 \/ 100/)
    expect(report).toMatch(/^pocket 0 +\d+/m)
  })

  it('prints a v2 (Lantern Falls) round with its score and pocket names', () => {
    const golden = GOLDEN_ROUNDS.find((g) => g.version === LANTERN_FALLS_CONFIG.version)!
    const report = replayReport(golden.seedHex, golden.roundId, golden.version)
    expect(report).toContain(`config     ${golden.version}`)
    expect(report).toContain(`endTick    ${golden.endTick}`)
    expect(report).toContain(`resultHash ${golden.resultHash}`)
    expect(report).toMatch(/^landed     \d+ \/ 100 \(lost \d+\)$/m)
    expect(report).toMatch(/^win        \d+\.\d{2} × bet/m)
    expect(report).toMatch(/^storms     \d+/m)
    expect(report).toMatch(/^pocket 3 HOARD +\d+/m)
  })
})
