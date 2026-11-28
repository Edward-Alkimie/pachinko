import { describe, expect, it } from 'vitest'
import { DEFAULT_CONFIG, buildPins } from '@pachinko/physics'
import { boardPixelSize, drawBalls, drawBoard, type PocketLabels } from './drawBoard'

/** Fake 2D context: every method is a no-op that is counted; gradients accept colour stops. */
function fakeContext() {
  const calls: Record<string, number> = {}
  const texts: string[] = []
  const gradient = { addColorStop() {} }
  const ctx = new Proxy({} as Record<string | symbol, unknown>, {
    get: (_target, prop) => (...args: unknown[]) => {
      calls[String(prop)] = (calls[String(prop)] ?? 0) + 1
      if (prop === 'fillText') texts.push(String(args[0]))
      if (prop === 'createRadialGradient' || prop === 'createLinearGradient') return gradient
    },
    set: () => true,
  })
  return { ctx: ctx as unknown as CanvasRenderingContext2D, calls, texts }
}

const POCKETS = DEFAULT_CONFIG.pockets.length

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
  it('draws each pin as a brass ball with a shadow (two circles per pin)', () => {
    const { ctx, calls } = fakeContext()
    const labels: PocketLabels = { tiers: new Array(POCKETS).fill('medium'), multipliers: null }
    drawBoard(ctx, DEFAULT_CONFIG, 10, labels)
    expect(calls.createRadialGradient).toBe(1 + buildPins(DEFAULT_CONFIG).length) // face + one per pin
    expect(calls.arc).toBeGreaterThanOrEqual(2 * buildPins(DEFAULT_CONFIG).length)
  })

  it('labels each pocket with its tier kanji and multiplier', () => {
    const { ctx, texts } = fakeContext()
    const labels: PocketLabels = {
      tiers: ['small', 'medium', 'medium', 'large', 'medium', 'medium', 'small'],
      multipliers: ['×0.5', '×1', '×2', '×10', '×2', '×1', '×0.5'],
    }
    drawBoard(ctx, DEFAULT_CONFIG, 10, labels)
    expect(texts).toEqual(['小', '×0.5', '中', '×1', '中', '×2', '大', '×10', '中', '×2', '中', '×1', '小', '×0.5'])
  })

  it('shows pocket numbers when there is no pay table', () => {
    const { ctx, texts } = fakeContext()
    drawBoard(ctx, DEFAULT_CONFIG, 10, { tiers: new Array(POCKETS).fill('medium'), multipliers: null })
    expect(texts.filter((t) => t.startsWith('#'))).toEqual(DEFAULT_CONFIG.pockets.map((p) => `#${p.id}`))
  })
})

describe('drawBalls', () => {
  it('draws one shaded circle per ball', () => {
    const { ctx, calls } = fakeContext()
    const balls = [
      { id: 0, x: 10, y: 10 },
      { id: 1, x: 20, y: 30 },
    ]
    drawBalls(ctx, balls, DEFAULT_CONFIG, 10)
    expect(calls.arc).toBe(2)
    expect(calls.createRadialGradient).toBe(2)
  })
})
