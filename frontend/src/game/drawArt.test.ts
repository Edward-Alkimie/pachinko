import { describe, expect, it } from 'vitest'
import { DEFAULT_CONFIG, spinnerAngle } from '@pachinko/physics'
import { drawArtBalls, drawArtBoard, drawArtOverlay, drawArtPockets, drawArtSpinners, type BoardArt } from './drawArt'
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

  it('paints nothing over the art (the dome fills the top of board.png)', () => {
    const f = fakeContext()
    drawArtBoard(f.ctx, ART, DEFAULT_CONFIG, S)
    expect(f.named('fillRect')).toEqual([])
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

  it('shows 入 IN with the balls landed and 鈴 BELLS out of 10 in the LCD frames', () => {
    const f = fakeContext()
    drawArtOverlay(f.ctx, DEFAULT_CONFIG, S, { ...base, bellRings: 2 })
    expect(f.texts()).toEqual(expect.arrayContaining(['入 IN', '42', '鈴 BELLS', '2/10']))
  })

  it('labels each pocket with its multiplier (pocket number without a pay table)', () => {
    const f = fakeContext()
    drawArtOverlay(f.ctx, DEFAULT_CONFIG, S, { ...base, multipliers: ['×1', '×1', '×1', '×2', '×1', '×1', '×1'] })
    expect(f.texts().filter((t) => t.startsWith('×'))).toEqual(['×1', '×1', '×1', '×2', '×1', '×1', '×1'])
    const g = fakeContext()
    drawArtOverlay(g.ctx, DEFAULT_CONFIG, S, base)
    expect(g.texts().filter((t) => t.startsWith('#'))).toHaveLength(7)
  })

  it('fills the bell lamps as rings add up, and shows 大当たり CHANCE! only at 10 rings', () => {
    const lamps = (rings: number) => {
      const f = fakeContext()
      drawArtOverlay(f.ctx, DEFAULT_CONFIG, S, { ...base, bellRings: rings })
      return { lit: f.values('fillStyle').filter((v) => v === '#ffd23f').length, texts: f.texts() }
    }
    const bells = DEFAULT_CONFIG.bells.length
    expect(lamps(0).lit).toBe(0)
    expect(lamps(3).lit).toBe(0)
    expect(lamps(4).lit).toBe(1 * bells)
    expect(lamps(7).lit).toBe(2 * bells)
    expect(lamps(9).lit).toBe(2 * bells)
    expect(lamps(9).texts).not.toContain('大当たり CHANCE!')
    expect(lamps(10).lit).toBe(3 * bells)
    expect(lamps(10).texts).toContain('大当たり CHANCE!')
    expect(lamps(14).texts).toContain('10/10')
  })
})

describe('drawArtPockets', () => {
  // drawImage(board, sx, sy, sw, sh, dx, dy, dw, dh): the chest copied from pocket `from` to pocket `to`.
  const chest = (from: number, to: number) => [ART.board, 9 + 15 * from, 144, 13, 10, (9 + 15 * to) * S, 144 * S, 13 * S, 10 * S]

  it("copies the art's gold chest onto each active pocket and a brown one over an inactive middle", () => {
    const f = fakeContext()
    drawArtPockets(f.ctx, ART, DEFAULT_CONFIG, S, [1, 2, 5])
    expect(f.named('drawImage').map((c) => c.args)).toEqual([chest(3, 1), chest(3, 2), chest(2, 3), chest(3, 5)])
  })

  it('leaves the gold middle chest when it is active', () => {
    const f = fakeContext()
    drawArtPockets(f.ctx, ART, DEFAULT_CONFIG, S, [0, 3, 6])
    expect(f.named('drawImage').map((c) => c.args)).toEqual([chest(3, 0), chest(3, 6)])
  })

  it('makes every chest brown before a round (the middle one too)', () => {
    const f = fakeContext()
    drawArtPockets(f.ctx, ART, DEFAULT_CONFIG, S, null)
    expect(f.named('drawImage').map((c) => c.args)).toEqual([chest(2, 3)])
  })
})
