import { describe, expect, it } from 'vitest'
import {
  CALM,
  FLAG_BLESSED,
  FLAG_JUMPED,
  LANTERN_FALLS_CONFIG,
  NEVER_LANDED,
  afterLanding,
  ballStream,
  bytesToUnit,
  circleOverlaps,
  encodeRoundResultV2,
  encodeStreamMessage,
  hashRoundResultV2,
  hmacSha256,
  parseSeed,
  scheduleOn,
  validateConfigV2,
  type MachineConfigV2,
} from '../../src/index'

const SEED = parseSeed('000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f')

describe('ball stream (SPEC §8.3)', () => {
  it('encodes round ‖ ball ‖ 0x02 ‖ block as 17 bytes', () => {
    expect(Array.from(encodeStreamMessage(1n, 2, 3))).toEqual([0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 2, 2, 0, 0, 0, 3])
  })

  it('draws 8 units per HMAC block, in order', () => {
    const s = ballStream(SEED, 1n, 0)
    const block0 = hmacSha256(SEED, encodeStreamMessage(1n, 0, 0))
    const block1 = hmacSha256(SEED, encodeStreamMessage(1n, 0, 1))
    const units = Array.from({ length: 9 }, () => s.unit())
    expect(units.slice(0, 8)).toEqual(Array.from({ length: 8 }, (_, k) => bytesToUnit(block0, 4 * k)))
    expect(units[8]).toBe(bytesToUnit(block1, 0))
    expect(s.drawn).toBe(9)
  })

  it('test vector: seed 00..1f, round 1, ball 0', () => {
    const s = ballStream(SEED, 1n, 0)
    expect(s.unit()).toBe(0.708730976562947)
    expect(s.between(-1, 1)).toBeCloseTo(2 * 0.7825651036109775 - 1, 15)
  })

  it('gives each ball its own stream', () => {
    expect(ballStream(SEED, 1n, 0).unit()).not.toBe(ballStream(SEED, 1n, 1).unit())
    expect(ballStream(SEED, 1n, 0).unit()).not.toBe(ballStream(SEED, 2n, 0).unit())
  })
})

describe('result hash v2 (SPEC §8.4)', () => {
  const balls = [
    { pocket: 3, bonus: 7, flags: FLAG_BLESSED | FLAG_JUMPED, landedTick: 1234 },
    { pocket: -1, bonus: 0, flags: 0, landedTick: NEVER_LANDED },
  ]
  const input = { version: 'pachinko-v0.2.0', seed: SEED, roundId: 1n, balls }

  it('encodes 7 bytes per ball after the header', () => {
    const bytes = encodeRoundResultV2(input)
    const header = 'PACHINKO-RESULT-V2'.length + 2 + 'pachinko-v0.2.0'.length + 32 + 8 + 4
    expect(bytes.length).toBe(header + 7 * 2)
    expect(Array.from(bytes.slice(header))).toEqual([3, 7, 3, 0, 0, 0x04, 0xd2, 0xff, 0, 0, 0xff, 0xff, 0xff, 0xff])
  })

  it('test vector', () => {
    expect(hashRoundResultV2(input)).toBe('8290a21400c96a192e96b8c3406cb0b2b5ac0b522d37dd1880956f04e06f080d')
  })

  it('rejects inconsistent records', () => {
    const bad = (b: (typeof balls)[number]) => () => encodeRoundResultV2({ ...input, balls: [b] })
    expect(bad({ pocket: -1, bonus: 0, flags: 0, landedTick: 5 })).toThrow(/lost ball/)
    expect(bad({ pocket: 2, bonus: 0, flags: 0, landedTick: NEVER_LANDED })).toThrow(/lost ball/)
    expect(bad({ pocket: 2, bonus: 300, flags: 0, landedTick: 5 })).toThrow(/bonus/)
    expect(bad({ pocket: 2, bonus: 0, flags: 4, landedTick: 5 })).toThrow(/flags/)
  })
})

describe('storm state', () => {
  const rules = { hoardPocket: 3, hitsForStorm: 2, stormMarbles: 2 }

  it('lights lanterns on calm HOARD landings and starts the storm at the last one', () => {
    let s = afterLanding(CALM, 1, rules)
    expect(s).toEqual(CALM)
    s = afterLanding(s, 3, rules)
    expect(s).toEqual({ lanterns: 1, storm: false, stormLeft: 0 })
    s = afterLanding(s, 3, rules)
    expect(s).toEqual({ lanterns: 2, storm: true, stormLeft: 2 })
  })

  it('counts down every storm landing, then calm returns with the lanterns out', () => {
    const storm = { lanterns: 2, storm: true, stormLeft: 2 }
    expect(afterLanding(storm, 0, rules)).toEqual({ ...storm, stormLeft: 1 })
    expect(afterLanding({ ...storm, stormLeft: 1 }, 3, rules)).toEqual(CALM)
  })
})

describe('config v2', () => {
  it('is valid', () => {
    expect(validateConfigV2(LANTERN_FALLS_CONFIG)).toEqual([])
  })

  it('ports the Godot schedules to ticks (t = tick / 120)', () => {
    const { rules } = LANTERN_FALLS_CONFIG
    for (const tick of [1, 479, 481, 600, 719, 720, 721, 1300]) {
      const t = tick / 120
      expect(scheduleOn(rules.breathCalm, tick)).toBe(t % 6 > 4)
      expect(scheduleOn(rules.updraft, tick)).toBe((t + 2) % 7.5 > 5)
    }
    expect(LANTERN_FALLS_CONFIG.timing.launchIntervalTicks).toBe(66)
    expect(LANTERN_FALLS_CONFIG.timing.timeoutTicks).toBe(4200)
  })

  it('reports problems', () => {
    const c = LANTERN_FALLS_CONFIG
    const broken: MachineConfigV2 = {
      ...c,
      timing: { ...c.timing, maxTicks: 10 },
      layout: {
        ...c.layout,
        settings: { ...c.layout.settings, use_magnets: true },
        sensors: { ...c.layout.sensors, rune: { kind: 'box', x: 0, y: 0, halfWidth: 1, halfHeight: 1, angle: 0.5 } },
      },
    }
    expect(validateConfigV2(broken)).toEqual([
      'maxTicks is too short for every ball to launch and time out',
      'magnet orbs are not supported in v2 (use_magnets must be false)',
      'sensor rune must not be rotated',
    ])
  })
})

describe('circleOverlaps', () => {
  it('tests a marble against circles and axis-aligned boxes', () => {
    const circle = { kind: 'circle', x: 0, y: 0, radius: 1 } as const
    const box = { kind: 'box', x: 0, y: 0, halfWidth: 1, halfHeight: 0.5, angle: 0 } as const
    expect(circleOverlaps(1.9, 0, 1, circle)).toBe(true)
    expect(circleOverlaps(2.1, 0, 1, circle)).toBe(false)
    expect(circleOverlaps(1.5, 0, 0.6, box)).toBe(true)
    expect(circleOverlaps(1.5, 0.9, 0.6, box)).toBe(false) // past the corner
  })
})
