/**
 * Draws the Sakura shrine board from its pixel art, the way sakura-pachinko/src/render.ts does:
 * board.png at the canvas scale (no smoothing), the taiko / pinwheel sprites turned to the physics
 * angle, the ball sprite, plus what the prototype layers over the art: bell lamps, ×n pocket labels,
 * the 入 IN / 鈴 BELLS LCDs and the 大当たり CHANCE! banner. The art matches the physics geometry
 * (boardArtAlignment.test.ts), so every sprite sits where the simulation puts it.
 */
import { spinnerAngle, type BallPosition, type MachineConfig } from '@pachinko/physics'
import { FONT_DIGITS, FONT_JP } from './theme'

export interface BoardArt {
  readonly board: HTMLImageElement
  readonly taiko: HTMLImageElement
  readonly pinwheel: HTMLImageElement
  readonly ball: HTMLImageElement
}

/** Sprite sizes in board units (= art pixels), as in sakura-pachinko. */
const SPINNER_SPRITE = 17
const BALL_SPRITE = 5
const LAMP_LIT = '#ffd23f'
const LAMP_OFF = '#3a2a2a'
/** The two LCD frames painted in board.png (board units). */
const LCD = { y: 169, width: 38, height: 24, left: 8, right: 74 }
const LABEL_Y = 158
const BANNER = { x: 28, y: 39, width: 64, height: 7.5 }

/** The empty title plate at the top of board.png (art px, end-exclusive); covered with frame stripes. */
const TITLE_PLATE = { x0: 4, y0: 3, x1: 117, y1: 25 }
const FRAME_RED = '#d9452b'
const FRAME_STRIPE = '#a8301e'

export function drawArtBoard(ctx: CanvasRenderingContext2D, art: BoardArt, config: MachineConfig, scale: number) {
  ctx.imageSmoothingEnabled = false
  ctx.drawImage(art.board, 0, 0, config.board.width * scale, config.board.height * scale)

  // Repaint the title plate as plain frame: red, with a dark stripe pixel wherever (x + y) % 9 == 0,
  // which continues the diagonal stripes of the art around it.
  const { x0, y0, x1, y1 } = TITLE_PLATE
  ctx.fillStyle = FRAME_RED
  ctx.fillRect(x0 * scale, y0 * scale, (x1 - x0) * scale, (y1 - y0) * scale)
  ctx.fillStyle = FRAME_STRIPE
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      if ((x + y) % 9 === 0) ctx.fillRect(x * scale, y * scale, scale, scale)
    }
  }
}

/** Each spinner's sprite, centred on it and turned to ω · tick · dt (the physics angle). */
export function drawArtSpinners(
  ctx: CanvasRenderingContext2D,
  art: BoardArt,
  config: MachineConfig,
  scale: number,
  tick: number,
) {
  ctx.imageSmoothingEnabled = false
  const half = (SPINNER_SPRITE / 2) * scale
  for (const s of config.spinners) {
    ctx.save()
    ctx.translate(s.x * scale, s.y * scale)
    ctx.rotate(spinnerAngle(s, tick, config.timing.tickHz))
    ctx.drawImage(s.sprite === 'taiko' ? art.taiko : art.pinwheel, -half, -half, SPINNER_SPRITE * scale, SPINNER_SPRITE * scale)
    ctx.restore()
  }
}

/** The ball sprite centred on each ball, snapped to whole pixels (crisp). */
export function drawArtBalls(
  ctx: CanvasRenderingContext2D,
  art: BoardArt,
  balls: readonly BallPosition[],
  _config: MachineConfig,
  scale: number,
) {
  ctx.imageSmoothingEnabled = false
  const half = BALL_SPRITE / 2
  for (const b of balls) {
    ctx.drawImage(
      art.ball,
      Math.round((b.x - half) * scale),
      Math.round((b.y - half) * scale),
      BALL_SPRITE * scale,
      BALL_SPRITE * scale,
    )
  }
}

export interface ArtOverlay {
  /** Balls landed so far (入 IN). */
  readonly landed: number
  /** Bell rings so far (display only). */
  readonly bellRings: number
  /** ×n per pocket from the House's pay table, or null (pocket numbers instead). */
  readonly multipliers: readonly string[] | null
}

/** What sakura-pachinko layers over the art: bell lamps, pocket labels, the two LCDs and the CHANCE banner. */
export function drawArtOverlay(ctx: CanvasRenderingContext2D, config: MachineConfig, scale: number, o: ArtOverlay) {
  const lit = Math.min(3, o.bellRings)
  ctx.save()

  // Bell lamps: 3 above each bell, lit one by one as the bells ring.
  for (const bell of config.bells) {
    for (let i = 0; i < 3; i++) {
      ctx.fillStyle = i < lit ? LAMP_LIT : LAMP_OFF
      ctx.fillRect((bell.x - 4 + i * 3) * scale, (bell.y - 13) * scale, 2 * scale, 2 * scale)
    }
  }

  // Pocket labels: one per pocket column, the middle one gold.
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.font = `20px ${FONT_DIGITS}`
  const column = config.pockets[1].xMax - config.pockets[1].xMin
  const last = config.pockets.length - 1
  config.pockets.forEach((p, k) => {
    const x = k < last ? p.xMax - column / 2 : p.xMin + column / 2
    ctx.fillStyle = k === Math.floor(last / 2) ? '#e8b84a' : '#f4ecd8'
    ctx.fillText(o.multipliers ? o.multipliers[k] : `#${k}`, x * scale, LABEL_Y * scale)
  })

  // The two LCDs painted in the art: 入 IN (balls landed) and 鈴 BELLS (rings, out of 3).
  const lcd = (left: number, label: string, value: string) => {
    const x = (left + LCD.width / 2) * scale
    ctx.fillStyle = '#c9a878'
    ctx.font = `13px ${FONT_JP}`
    ctx.fillText(label, x, (LCD.y + 6) * scale)
    ctx.fillStyle = '#e8b84a'
    ctx.font = `36px ${FONT_DIGITS}`
    ctx.fillText(value, x, (LCD.y + 15.5) * scale)
  }
  lcd(LCD.left, '入 IN', String(o.landed))
  lcd(LCD.right, '鈴 BELLS', `${lit}/3`)

  // 大当たり CHANCE! once all three bells are lit.
  if (lit === 3) {
    const { x, y, width, height } = BANNER
    ctx.fillStyle = '#1a1414'
    ctx.fillRect(x * scale - 3, y * scale - 3, width * scale + 6, height * scale + 10)
    ctx.fillStyle = '#e8b84a'
    ctx.fillRect(x * scale, y * scale, width * scale, height * scale)
    ctx.fillStyle = '#1a1414'
    ctx.font = `18px ${FONT_JP}`
    ctx.fillText('大当たり CHANCE!', (x + width / 2) * scale, (y + height / 2) * scale)
  }
  ctx.restore()
}
