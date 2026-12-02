import { describe, expect, it } from 'vitest'
import { DEFAULT_CONFIG, spinnerAngle } from '@pachinko/physics'
import { drawArtBalls, drawArtBoard, drawArtOverlay, drawArtSpinners, type BoardArt } from './drawArt'
import { fakeContext, near } from './fakeContext'

const img = (name: string) => ({ name }) as unknown as HTMLImageElement
const ART: BoardArt = { board: img('board'), taiko: img('taiko'), pinwheel: img('pinwheel'), ball: img('ball') }
const S = 4

describe('drawArtBoard', () => {
  it('paints board.png over the whole board, without smoothing (crisp pixel art)', () => {
    const f = fakeContext()
    drawArtBoard(f.ctx, ART, DEFAULT_CONFIG, S)
    expect(f.named('drawImage').map((c) => c.args)).toEqual([[ART.board, 0, 0, 120 * S, 200 * S]])
    expect(f.values('imageSmoothingEnabled')).toContain(false)
  })

  it('paints over the empty title plate at the top with the frame stripes', () => {
    const f = fakeContext()
    drawArtBoard(f.ctx, ART, DEFAULT_CONFIG, S)
    const rects = f.named('fillRect').map((c) => c.args)
    expect(rects[0]).toEqual([4 * S, 3 * S, 113 * S, 22 * S]) // the plate, filled with frame red
    expect(f.values('fillStyle')).toEqual(['#d9452b', '#a8301e'])
    // stripes: one dark pixel wherever (x + y) is a multiple of 9, as in the art around it
    const stripes = rects.slice(1).map(([x, y]) => [Number(x) / S, Number(y) / S])
    expect(stripes.every(([x, y]) => (x + y) % 9 === 0)).toBe(true)
    expect(stripes).toContainEqual([6, 3])
  })
})

describe('drawArtSpinners', () => {
  it('draws each spinner sprite centred on it, turned to its physics angle', () => {
    const f = fakeContext()
    drawArtSpinners(f.ctx, ART, DEFAULT_CONFIG, S, 300)
    const turns = f.named('rotate').map((c) => near(c.args[0]))
    const sprites = f.named('drawImage').map((c) => c.args)
    DEFAULT_CONFIG.spinners.forEach((s) => {
      expect(turns).toContain(near(spinnerAngle(s, 300, DEFAULT_CONFIG.timing.tickHz)))
      expect(sprites).toContainEqual([s.sprite === 'taiko' ? ART.taiko : ART.pinwheel, -8.5 * S, -8.5 * S, 17 * S, 17 * S])
    })
    expect(f.named('translate').map((c) => c.args.map(near))).toEqual(
      DEFAULT_CONFIG.spinners.map((s) => [near(s.x * S), near(s.y * S)]),
    )
  })
})

describe('drawArtBalls', () => {
  it('draws the ball sprite centred on each ball, on whole pixels', () => {
    const f = fakeContext()
    drawArtBalls(f.ctx, ART, [{ id: 0, x: 50.3, y: 60.6 }], DEFAULT_CONFIG, S)
    expect(f.named('drawImage').map((c) => c.args)).toEqual([
      [ART.ball, Math.round((50.3 - 2.5) * S), Math.round((60.6 - 2.5) * S), 5 * S, 5 * S],
    ])
  })
})

describe('drawArtOverlay', () => {
  const base = { landed: 42, bellRings: 0, multipliers: null as readonly string[] | null }

  it('shows 入 IN with the balls landed and 鈴 BELLS out of 3 in the LCD frames', () => {
    const f = fakeContext()
    drawArtOverlay(f.ctx, DEFAULT_CONFIG, S, { ...base, bellRings: 2 })
    expect(f.texts()).toEqual(expect.arrayContaining(['入 IN', '42', '鈴 BELLS', '2/3']))
  })

  it('labels each pocket with its multiplier (pocket number without a pay table)', () => {
    const f = fakeContext()
    drawArtOverlay(f.ctx, DEFAULT_CONFIG, S, { ...base, multipliers: ['×1', '×1', '×1', '×2', '×1', '×1', '×1'] })
    expect(f.texts().filter((t) => t.startsWith('×'))).toEqual(['×1', '×1', '×1', '×2', '×1', '×1', '×1'])
    const g = fakeContext()
    drawArtOverlay(g.ctx, DEFAULT_CONFIG, S, base)
    expect(g.texts().filter((t) => t.startsWith('#'))).toHaveLength(7)
  })

  it('lights the bell lamps one by one, and shows 大当たり CHANCE! at 3 bells', () => {
    const lamps = (rings: number) => {
      const f = fakeContext()
      drawArtOverlay(f.ctx, DEFAULT_CONFIG, S, { ...base, bellRings: rings })
      return { lit: f.values('fillStyle').filter((v) => v === '#ffd23f').length, texts: f.texts() }
    }
    expect(lamps(0).lit).toBe(0)
    expect(lamps(2).lit).toBe(2 * DEFAULT_CONFIG.bells.length)
    expect(lamps(2).texts).not.toContain('大当たり CHANCE!')
    expect(lamps(5).lit).toBe(3 * DEFAULT_CONFIG.bells.length)
    expect(lamps(5).texts).toContain('大当たり CHANCE!')
    expect(lamps(5).texts).toContain('3/3')
  })
})
