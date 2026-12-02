import { describe, expect, it } from 'vitest'
import { DEFAULT_CONFIG, ballsPerSecond, spinnerAngle, validateConfig, type MachineConfig } from '../src/config'
import { SAKURA_LEVEL } from '../src/sakuraLevel'

/** Returns a modified copy of the default config (never mutates the original). */
function withChanges(change: (c: MachineConfig) => MachineConfig): MachineConfig {
  return change(structuredClone(DEFAULT_CONFIG) as MachineConfig)
}

describe('DEFAULT_CONFIG (machine pachinko-v0.2.0, the Sakura shrine board)', () => {
  it('is valid and versioned', () => {
    expect(DEFAULT_CONFIG.version).toBe('pachinko-v0.2.0')
    expect(validateConfig(DEFAULT_CONFIG)).toEqual([])
  })

  it('fires one ball every 18 ticks at 120 Hz, 100 balls per round', () => {
    expect(DEFAULT_CONFIG.timing).toMatchObject({ tickHz: 120, launchIntervalTicks: 18, ballsPerRound: 100 })
    expect(ballsPerSecond(DEFAULT_CONFIG)).toBeCloseTo(120 / 18)
  })

  it('is frozen so nobody can change the shared board by accident', () => {
    expect(Object.isFrozen(DEFAULT_CONFIG)).toBe(true)
    expect(Object.isFrozen(DEFAULT_CONFIG.pins)).toBe(true)
    expect(Object.isFrozen(DEFAULT_CONFIG.spinners[0].arms[0])).toBe(true)
  })

  it("carries Sakura's geometry unchanged: walls, pins, kickers, spinners, zones, bells", () => {
    const fixed = SAKURA_LEVEL.fixed
    expect(DEFAULT_CONFIG.board).toEqual({ width: 120, height: 200 })
    expect(DEFAULT_CONFIG.walls).toHaveLength(fixed.filter((f) => f.s === 'poly').length)
    expect(DEFAULT_CONFIG.walls[0].points[0]).toEqual({ x: 8, y: 158 })
    expect(DEFAULT_CONFIG.pins).toHaveLength(50)
    expect(DEFAULT_CONFIG.kickers).toEqual([
      { x: 46, y: 124, r: 3.5, restitution: 1.3 },
      { x: 74, y: 124, r: 3.5, restitution: 1.3 },
    ])
    expect(DEFAULT_CONFIG.spinners.map((s) => [s.name, s.sprite, s.arms.length])).toEqual(
      SAKURA_LEVEL.spinners.map((s) => [s.name, s.sprite, s.arm_colliders.length]),
    )
    expect(DEFAULT_CONFIG.zones).toHaveLength(2)
    expect(DEFAULT_CONFIG.zones[0]).toEqual({ x: 17, y: 48, width: 22, height: 12, force: { x: 260, y: 60 } })
    expect(DEFAULT_CONFIG.bells.map((b) => [b.x, b.y, b.ringRadius])).toEqual(SAKURA_LEVEL.bells.map((b) => [b.x, b.y, b.ring_r]))
    expect(DEFAULT_CONFIG.exitY).toBe(148)
  })

  it("spawns balls across Sakura's spawn range: x in [41, 81], vx in ±30", () => {
    const { x, spreadX, maxVx, y } = DEFAULT_CONFIG.launcher
    expect([x - spreadX, x + spreadX, maxVx, y]).toEqual([41, 81, 30, 37.5])
  })

  it("has 7 pockets covering the board, matching Sakura's floor((x − 8) / 15) clamped to 0..6", () => {
    const { pockets, board } = DEFAULT_CONFIG
    expect(pockets.map((p) => [p.id, p.xMin, p.xMax])).toEqual([
      [0, 0, 23],
      [1, 23, 38],
      [2, 38, 53],
      [3, 53, 68],
      [4, 68, 83],
      [5, 83, 98],
      [6, 98, board.width],
    ])
  })
})

describe('spinnerAngle', () => {
  it('is ω · tick · dt: a pure function of the tick, never accumulated', () => {
    const taiko = DEFAULT_CONFIG.spinners.find((s) => s.name === 'taiko')!
    expect(spinnerAngle(taiko, 0, 120)).toBe(0)
    expect(spinnerAngle(taiko, 120, 120)).toBeCloseTo(taiko.omega)
    expect(spinnerAngle(taiko, 7, 120)).toBe(taiko.omega * 7 * (1 / 120))
  })
})

describe('validateConfig catches broken configs', () => {
  it('pockets with a gap', () => {
    const bad = withChanges((c) => ({
      ...c,
      pockets: c.pockets.map((p, i) => (i === 1 ? { ...p, xMin: p.xMin + 1 } : p)),
    }))
    expect(validateConfig(bad).join()).toMatch(/pocket/i)
  })

  it('maxTicks too small to launch every ball', () => {
    const bad = withChanges((c) => ({ ...c, timing: { ...c.timing, maxTicks: 100 } }))
    expect(validateConfig(bad).join()).toMatch(/maxTicks/)
  })

  it('launch area outside the board', () => {
    const bad = withChanges((c) => ({ ...c, launcher: { ...c.launcher, spreadX: 100 } }))
    expect(validateConfig(bad).join()).toMatch(/launch/i)
  })

  it('a spinner or zone outside the board', () => {
    const spinner = withChanges((c) => ({ ...c, spinners: c.spinners.map((s, i) => (i === 0 ? { ...s, x: 500 } : s)) }))
    expect(validateConfig(spinner).join()).toMatch(/spinner/i)
    const zone = withChanges((c) => ({ ...c, zones: c.zones.map((z, i) => (i === 0 ? { ...z, y: -50 } : z)) }))
    expect(validateConfig(zone).join()).toMatch(/zone/i)
  })

  it('an exit line outside the board, or non-positive physical values', () => {
    expect(validateConfig(withChanges((c) => ({ ...c, exitY: 250 }))).join()).toMatch(/exitY/)
    expect(validateConfig(withChanges((c) => ({ ...c, ball: { ...c.ball, radius: 0 } }))).join()).toMatch(/radius/)
  })
})
