import { describe, expect, it } from 'vitest'
import { DEFAULT_CONFIG, spinnerAngle } from '@pachinko/physics'
import { boardPixelSize, drawBalls, drawBoard, drawSpinners, type PocketLabels } from './drawBoard'
import { fakeContext, near } from './fakeContext'

const POCKETS = DEFAULT_CONFIG.pockets.length
const PLAIN: PocketLabels = { tiers: new Array(POCKETS).fill('medium'), multipliers: null }
const key = (...n: unknown[]) => n.map(near).join(',')

describe('boardPixelSize', () => {
  it('is the board in its own units times the scale', () => {
    expect(boardPixelSize(DEFAULT_CONFIG, 4)).toEqual({ width: 480, height: 800 })
  })
})

describe('drawBoard (machine pachinko-v0.3.0)', () => {
  it('draws every pin and kicker exactly where the physics puts it, at its radius', () => {
    const f = fakeContext()
    drawBoard(f.ctx, DEFAULT_CONFIG, 4, PLAIN)
    const arcs = new Set(f.named('arc').map((c) => key(c.args[0], c.args[1], c.args[2])))
    for (const p of [...DEFAULT_CONFIG.pins, ...DEFAULT_CONFIG.kickers]) {
      expect(arcs.has(key(p.x, p.y, p.r)), `circle at ${p.x},${p.y}`).toBe(true)
    }
  })

  it('traces every wall and rail through its physics points', () => {
    const f = fakeContext()
    drawBoard(f.ctx, DEFAULT_CONFIG, 4, PLAIN)
    const points = new Set(f.calls.filter((c) => c.name === 'moveTo' || c.name === 'lineTo').map((c) => key(...c.args)))
    for (const wall of DEFAULT_CONFIG.walls) {
      for (const p of wall.points) expect(points.has(key(p.x, p.y)), `wall point ${p.x},${p.y}`).toBe(true)
    }
  })

  it('rings each bell', () => {
    const f = fakeContext()
    drawBoard(f.ctx, DEFAULT_CONFIG, 4, PLAIN)
    const arcs = new Set(f.named('arc').map((c) => key(c.args[0], c.args[1], c.args[2])))
    for (const b of DEFAULT_CONFIG.bells) expect(arcs.has(key(b.x, b.y, b.ringRadius))).toBe(true)
  })

  it('is flat pixel art: no gradients', () => {
    const f = fakeContext()
    drawBoard(f.ctx, DEFAULT_CONFIG, 4, PLAIN)
    expect(f.count('createRadialGradient') + f.count('createLinearGradient')).toBe(0)
  })

  it('labels each pocket with its tier kanji and multiplier', () => {
    const f = fakeContext()
    const labels: PocketLabels = {
      tiers: ['small', 'medium', 'medium', 'large', 'medium', 'medium', 'small'],
      multipliers: ['×0.5', '×1', '×2', '×10', '×2', '×1', '×0.5'],
    }
    drawBoard(f.ctx, DEFAULT_CONFIG, 4, labels)
    expect(f.texts()).toEqual(['小', '×0.5', '中', '×1', '中', '×2', '大', '×10', '中', '×2', '中', '×1', '小', '×0.5'])
  })

  it('shows pocket numbers when there is no pay table, in the Sakura pixel fonts', () => {
    const f = fakeContext()
    drawBoard(f.ctx, DEFAULT_CONFIG, 4, PLAIN)
    expect(f.texts().filter((t) => t.startsWith('#'))).toEqual(DEFAULT_CONFIG.pockets.map((p) => `#${p.id}`))
    const fonts = f.values('font').map(String)
    expect(fonts.some((font) => font.includes('DotGothic16'))).toBe(true)
    expect(fonts.some((font) => font.includes('VT323'))).toBe(true)
  })
})

describe('drawSpinners', () => {
  it('turns each spinner to its physics angle at the tick (ω · tick · dt)', () => {
    const f = fakeContext()
    drawSpinners(f.ctx, DEFAULT_CONFIG, 4, 250)
    const angles = f.named('rotate').map((c) => near(c.args[0]))
    for (const s of DEFAULT_CONFIG.spinners) {
      expect(angles).toContain(near(spinnerAngle(s, 250, DEFAULT_CONFIG.timing.tickHz)))
    }
  })
})

describe('drawBalls', () => {
  it('draws each ball at its frame position with the physics radius, without gradients', () => {
    const f = fakeContext()
    const balls = [
      { id: 0, x: 50, y: 60 },
      { id: 1, x: 70, y: 90 },
    ]
    drawBalls(f.ctx, balls, DEFAULT_CONFIG, 4)
    const r = DEFAULT_CONFIG.ball.radius
    const drawn = new Set(f.named('arc').filter((c) => near(c.args[2]) === near(r)).map((c) => key(c.args[0], c.args[1])))
    expect(drawn).toEqual(new Set([key(50, 60), key(70, 90)]))
    expect(f.count('createRadialGradient')).toBe(0)
  })
})
