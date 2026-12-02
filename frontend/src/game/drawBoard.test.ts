import { describe, expect, it } from 'vitest'
import { DEFAULT_CONFIG, buildDividers, buildPins, buildWalls, type Box } from '@pachinko/physics'
import { boardPixelSize, drawBalls, drawBoard, type PocketLabels } from './drawBoard'
import { fakeContext, near } from './fakeContext'

const POCKETS = DEFAULT_CONFIG.pockets.length
const PLAIN: PocketLabels = { tiers: new Array(POCKETS).fill('medium'), multipliers: null }
const key = (...n: unknown[]) => n.map(near).join(',')
const boxKey = (b: Box) => key(b.x - b.halfWidth, b.y - b.halfHeight, b.halfWidth * 2, b.halfHeight * 2)

describe('boardPixelSize', () => {
  it('includes the walls on both sides', () => {
    const { board, wallThickness } = DEFAULT_CONFIG
    expect(boardPixelSize(DEFAULT_CONFIG, 10)).toEqual({
      width: (board.width + 2 * wallThickness) * 10,
      height: (board.height + 2 * wallThickness) * 10,
    })
  })
})

describe('drawBoard', () => {
  it('draws every pin exactly where the physics puts it, at the physics radius', () => {
    const f = fakeContext()
    drawBoard(f.ctx, DEFAULT_CONFIG, 10, PLAIN)
    const r = DEFAULT_CONFIG.pin.radius
    const drawn = new Set(f.named('arc').filter((c) => near(c.args[2]) === near(r)).map((c) => key(c.args[0], c.args[1])))
    const pins = buildPins(DEFAULT_CONFIG)
    for (const p of pins) expect(drawn.has(key(p.x, p.y)), `pin at ${p.x},${p.y}`).toBe(true)
    expect(f.count('arc')).toBe(2 * pins.length) // a flat pin + its offset shadow; nothing else is round
  })

  it('draws the walls and pocket dividers on the physics boxes', () => {
    const f = fakeContext()
    drawBoard(f.ctx, DEFAULT_CONFIG, 10, PLAIN)
    const rects = new Set(f.named('fillRect').map((c) => key(...c.args)))
    for (const wall of buildWalls(DEFAULT_CONFIG)) expect(rects.has(boxKey(wall)), 'wall').toBe(true)
    for (const divider of buildDividers(DEFAULT_CONFIG)) expect(rects.has(boxKey(divider)), 'divider').toBe(true)
  })

  it('is flat pixel art: no gradients', () => {
    const f = fakeContext()
    drawBoard(f.ctx, DEFAULT_CONFIG, 10, PLAIN)
    expect(f.count('createRadialGradient') + f.count('createLinearGradient')).toBe(0)
  })

  it('labels each pocket with its tier kanji and multiplier', () => {
    const f = fakeContext()
    const labels: PocketLabels = {
      tiers: ['small', 'medium', 'medium', 'large', 'medium', 'medium', 'small'],
      multipliers: ['×0.5', '×1', '×2', '×10', '×2', '×1', '×0.5'],
    }
    drawBoard(f.ctx, DEFAULT_CONFIG, 10, labels)
    expect(f.texts()).toEqual(['小', '×0.5', '中', '×1', '中', '×2', '大', '×10', '中', '×2', '中', '×1', '小', '×0.5'])
  })

  it('shows pocket numbers when there is no pay table', () => {
    const f = fakeContext()
    drawBoard(f.ctx, DEFAULT_CONFIG, 10, PLAIN)
    expect(f.texts().filter((t) => t.startsWith('#'))).toEqual(DEFAULT_CONFIG.pockets.map((p) => `#${p.id}`))
  })

  it('writes the labels in the Sakura pixel fonts', () => {
    const f = fakeContext()
    drawBoard(f.ctx, DEFAULT_CONFIG, 10, PLAIN)
    const fonts = f.values('font').map(String)
    expect(fonts.some((font) => font.includes('DotGothic16'))).toBe(true)
    expect(fonts.some((font) => font.includes('VT323'))).toBe(true)
  })
})

describe('drawBalls', () => {
  it('draws each ball at its frame position with the physics radius, without gradients', () => {
    const f = fakeContext()
    const balls = [
      { id: 0, x: 10, y: 10 },
      { id: 1, x: 20, y: 30 },
    ]
    drawBalls(f.ctx, balls, DEFAULT_CONFIG, 10)
    const r = DEFAULT_CONFIG.ball.radius
    const drawn = new Set(f.named('arc').filter((c) => near(c.args[2]) === near(r)).map((c) => key(c.args[0], c.args[1])))
    expect(drawn).toEqual(new Set([key(10, 10), key(20, 30)]))
    expect(f.count('createRadialGradient')).toBe(0)
  })
})
