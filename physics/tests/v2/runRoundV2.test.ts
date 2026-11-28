import { beforeAll, describe, expect, it } from 'vitest'
import {
  LANTERN_FALLS_CONFIG,
  NEVER_LANDED,
  hashRoundResultV2,
  initPhysics,
  ballStream,
  createMachineV2,
  createRoundRunnerV2,
  createScorer,
  parseSeed,
  payRulesFor,
  runRoundV2,
  scoreRound,
  type MachineConfigV2,
  type RoundResultV2,
} from '../../src/index'

const SEED_A = parseSeed('000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f')
const SEED_B = parseSeed('ff'.repeat(32))
/** 12 balls keep these tests quick; the golden fixture below runs the full 100-ball round. */
const SMALL: MachineConfigV2 = { ...LANTERN_FALLS_CONFIG, timing: { ...LANTERN_FALLS_CONFIG.timing, ballsPerRound: 12 } }
const POCKETS = LANTERN_FALLS_CONFIG.layout.sensors.pockets.length

let a: RoundResultV2
let aAgain: RoundResultV2
let b: RoundResultV2

beforeAll(async () => {
  await initPhysics()
  a = runRoundV2(SEED_A, 1n, SMALL, { recordEvery: 4 })
  aAgain = runRoundV2(SEED_A, 1n, SMALL, { recordEvery: 4 })
  b = runRoundV2(SEED_B, 1n, SMALL)
})

describe('runRoundV2', () => {
  it('returns one valid record per ball', () => {
    expect(a.balls).toHaveLength(12)
    for (const r of a.balls) {
      expect(r.pocket >= -1 && r.pocket < POCKETS).toBe(true)
      expect(r.pocket === -1).toBe(r.landedTick === NEVER_LANDED)
      expect(r.bonus).toBeGreaterThanOrEqual(0)
    }
  })

  it('is deterministic: same seed and round give identical records, hash and frames', () => {
    expect(aAgain.balls).toEqual(a.balls)
    expect(aAgain.resultHash).toBe(a.resultHash)
    expect(aAgain.frames).toEqual(a.frames)
  })

  it('gives a different result for a different seed', () => {
    expect(b.resultHash).not.toBe(a.resultHash)
  })

  it('lists landings in landing order, never before the ball could launch', () => {
    const ticks = a.landingOrder.map((id) => a.balls[id].landedTick)
    expect([...ticks].sort((x, y) => x - y)).toEqual(ticks)
    a.landingOrder.forEach((id) => expect(a.balls[id].landedTick).toBeGreaterThan(id * SMALL.timing.launchIntervalTicks))
    expect(a.landingOrder.length + a.losses.length).toBe(12)
  })

  it('reports the hash of its own records', () => {
    expect(a.resultHash).toBe(hashRoundResultV2({ version: SMALL.version, seed: SEED_A, roundId: 1n, balls: a.balls }))
  })

  it('records frames with the moving parts', () => {
    expect(a.frames.length).toBeGreaterThan(0)
    const f = a.frames[10]
    expect(f.tick).toBe(44)
    expect(f.gears).toHaveLength(1)
    expect(f.windmills).toHaveLength(2)
    expect(f.arms).toHaveLength(2)
    expect(f.gears[0]).toBeLessThan(0) // turns clockwise
  })

  it('collects bonuses: nearly every marble takes the sky jump', () => {
    expect(a.balls.filter((r) => r.flags & 0b10).length).toBeGreaterThanOrEqual(10)
  })
})

describe('full 100-ball round', () => {
  let full: RoundResultV2
  beforeAll(() => {
    full = runRoundV2(SEED_A, 1n, LANTERN_FALLS_CONFIG, { recordEvery: 1 })
  })

  it('golden fixture (SPEC §8.4, provisional until the Godot calibration): seed 00..1f, round 1', () => {
    expect(full.endTick).toBe(24109)
    expect(full.resultHash).toBe('26585731fdf7e945958d410c05e4b5e189bb4426ae1912703c67dd1fc640df9c')
  })

  it('scoring one landing at a time (createScorer) equals scoreRound', () => {
    const rules = payRulesFor(LANTERN_FALLS_CONFIG)
    const scorer = createScorer(rules)
    const balls = full.landingOrder.map((id) => scorer.land(id, full.balls[id]).ball)
    const whole = scoreRound(full, rules)
    expect(balls).toEqual(whole.balls)
    expect(scorer.totalBps).toBe(whole.totalBps)
    expect(() => scorer.land(0, { pocket: -1, bonus: 0, flags: 0, landedTick: NEVER_LANDED })).toThrow(/pocket/)
  })

  it('scoring sees the storm start and end at the same landings as the physics', () => {
    const score = scoreRound(full, payRulesFor(LANTERN_FALLS_CONFIG))
    expect(score.storms).toBeGreaterThan(0)
    const stormAt = new Map(full.frames.map((f) => [f.tick, f.storm]))
    for (const b of score.balls) expect(stormAt.get(full.balls[b.ballId].landedTick)).toBe(b.stormAfter)
  })
})

describe('createMachineV2 (live stepping, as the arcade uses it)', () => {
  it('launches on demand, at most 12 in play, and reports landings, bonuses and losses', () => {
    const m = createMachineV2(LANTERN_FALLS_CONFIG)
    try {
      for (let id = 0; id < 12; id++) m.launch(id, ballStream(SEED_A, 7n, id))
      expect(m.canLaunch()).toBe(false)
      expect(() => m.launch(12, ballStream(SEED_A, 7n, 12))).toThrow(/12 marbles/)
      const landed: number[] = []
      let jumps = 0
      for (let i = 0; i < 120 * 30 && landed.length === 0; i++) {
        const e = m.step()
        expect(e.tick).toBe(i + 1)
        landed.push(...e.landed.map((l) => l.ballId))
        jumps += e.bonuses.filter((b) => b.kind === 'jump').length
      }
      expect(landed.length).toBeGreaterThan(0)
      expect(jumps).toBeGreaterThan(0)
      expect(m.canLaunch()).toBe(true)
      expect(m.snapshot().balls).toHaveLength(m.inPlay)
      const ended = m.end()
      expect(ended).toHaveLength(12 - landed.length)
      expect(ended.every((l) => l.reason === 'roundEnd' && l.record.landedTick === NEVER_LANDED)).toBe(true)
      expect(m.inPlay).toBe(0)
    } finally {
      m.free()
    }
  })
})

describe('createRoundRunnerV2 (a seeded round stepped live)', () => {
  it('gives the same result as runRoundV2, and refuses to step past the end', () => {
    const runner = createRoundRunnerV2(SEED_A, 1n, SMALL)
    try {
      let landed = 0
      while (!runner.done) landed += runner.step().landed.length
      expect(runner.launched).toBe(12)
      const r = runner.result()
      expect(r.resultHash).toBe(a.resultHash)
      expect(r.balls).toEqual(a.balls)
      expect(landed).toBe(r.landingOrder.length)
      expect(runner.result()).toBe(r)
      expect(() => runner.step()).toThrow(/over/)
    } finally {
      runner.free()
    }
  })
})
