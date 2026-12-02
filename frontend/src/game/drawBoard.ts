/**
 * Paints the machine: the static board (frame, face, pins, pockets) and the moving balls, in the Sakura
 * shrine pixel style. Pure drawing over a 2D context; the geometry comes from @pachinko/physics, so what
 * you see is exactly what the simulation uses. Only the look lives here (colours and fonts: ./theme.ts).
 */
import {
  buildDividers,
  buildPins,
  buildWalls,
  pocketCentres,
  type BallPosition,
  type Box,
  type MachineConfig,
} from '@pachinko/physics'
import { TIER_KANJI, type Tier } from './payTable'
import { BOARD_COLORS, FONT_DIGITS, FONT_JP, TIER_COLORS } from './theme'

const KANJI_FONT_PX = 20
const MULTIPLIER_FONT_PX = 18
const LAUNCH_DASH_CM = 0.6
/** Gold trim along the inside of the frame, ink outline around it (board units, cm). */
const TRIM_CM = 0.3
const OUTLINE_CM = 0.3
/** Diagonal stripes on the lacquer walls. */
const STRIPE_GAP_CM = 1.2
const STRIPE_WIDTH_CM = 0.4
/** Star-dot grid on the face: one dot per cell, every 7th cell a brighter star. */
const DOT_CELL_CM = 2
const DOT_CM = 0.2
const STAR_CM = 0.3
/** Coloured band at the top of each pocket well. */
const TIER_BAND_CM = 0.8

/** What the pockets show: a tier per pocket, and its multiplier label (e.g. `×2`) when known. */
export interface PocketLabels {
  readonly tiers: readonly Tier[]
  /** One per pocket, or null when there is no pay table (the pocket number is shown instead). */
  readonly multipliers: readonly string[] | null
}

/** Canvas size in CSS pixels for a given scale (pixels per centimetre). */
export function boardPixelSize(config: MachineConfig, scale: number) {
  const t = config.wallThickness
  return {
    width: (config.board.width + 2 * t) * scale,
    height: (config.board.height + 2 * t) * scale,
  }
}

function fillBox(ctx: CanvasRenderingContext2D, b: Box) {
  ctx.fillRect(b.x - b.halfWidth, b.y - b.halfHeight, b.halfWidth * 2, b.halfHeight * 2)
}

/** Night-sky face: flat navy, a fixed grid of star dots, and Mt Fuji behind the lower pins. */
function drawFace(ctx: CanvasRenderingContext2D, config: MachineConfig) {
  const { width: w, height: h } = config.board
  ctx.fillStyle = BOARD_COLORS.face
  ctx.fillRect(0, 0, w, h)

  // Dots sit at a fixed offset inside each cell, chosen by the cell number, so the pattern is stable.
  const cols = Math.ceil(w / DOT_CELL_CM)
  for (let row = 0; row * DOT_CELL_CM < h; row++) {
    for (let col = 0; col < cols; col++) {
      const n = row * cols + col
      const star = n % 7 === 3
      const size = star ? STAR_CM : DOT_CM
      const x = col * DOT_CELL_CM + (((n * 37) % 10) / 10) * (DOT_CELL_CM - size)
      const y = row * DOT_CELL_CM + (((n * 53) % 10) / 10) * (DOT_CELL_CM - size)
      ctx.fillStyle = star ? BOARD_COLORS.faceStar : BOARD_COLORS.faceDot
      ctx.fillRect(x, y, size, size)
    }
  }

  // Mt Fuji: a wide silhouette standing on the pocket lip, its peak at 60 % of the board height.
  const base = h - config.pocketDepth
  const peakY = h * 0.6
  const halfBase = w * 0.42
  const cap = (base - peakY) * 0.28
  const capHalf = halfBase * 0.28
  ctx.fillStyle = BOARD_COLORS.fuji
  ctx.beginPath()
  ctx.moveTo(w / 2 - halfBase, base)
  ctx.lineTo(w / 2 - capHalf * 0.5, peakY)
  ctx.lineTo(w / 2 + capHalf * 0.5, peakY)
  ctx.lineTo(w / 2 + halfBase, base)
  ctx.closePath()
  ctx.fill()
  ctx.fillStyle = BOARD_COLORS.fujiSnow
  ctx.beginPath()
  ctx.moveTo(w / 2 - capHalf * 0.5, peakY)
  ctx.lineTo(w / 2 + capHalf * 0.5, peakY)
  ctx.lineTo(w / 2 + capHalf, peakY + cap)
  ctx.lineTo(w / 2 + capHalf * 0.35, peakY + cap * 0.7)
  ctx.lineTo(w / 2, peakY + cap)
  ctx.lineTo(w / 2 - capHalf * 0.35, peakY + cap * 0.7)
  ctx.lineTo(w / 2 - capHalf, peakY + cap)
  ctx.closePath()
  ctx.fill()
}

/** Vermilion lacquer walls with darker diagonal stripes, a gold trim inside and an ink outline. */
function drawFrame(ctx: CanvasRenderingContext2D, config: MachineConfig) {
  const { width: w, height: h } = config.board
  const t = config.wallThickness
  for (const wall of buildWalls(config)) {
    ctx.fillStyle = BOARD_COLORS.lacquer
    fillBox(ctx, wall)
    ctx.save()
    ctx.beginPath()
    ctx.rect(wall.x - wall.halfWidth, wall.y - wall.halfHeight, wall.halfWidth * 2, wall.halfHeight * 2)
    ctx.clip()
    ctx.strokeStyle = BOARD_COLORS.lacquerDark
    ctx.lineWidth = STRIPE_WIDTH_CM
    const top = wall.y - wall.halfHeight
    const bottom = wall.y + wall.halfHeight
    const span = bottom - top
    for (let x = wall.x - wall.halfWidth - span; x < wall.x + wall.halfWidth; x += STRIPE_GAP_CM) {
      ctx.beginPath()
      ctx.moveTo(x, bottom)
      ctx.lineTo(x + span, top)
      ctx.stroke()
    }
    ctx.restore()
  }

  ctx.strokeStyle = BOARD_COLORS.gold
  ctx.lineWidth = TRIM_CM
  ctx.strokeRect(-TRIM_CM / 2, -TRIM_CM / 2, w + TRIM_CM, h + TRIM_CM)
  ctx.strokeStyle = BOARD_COLORS.ink
  ctx.lineWidth = OUTLINE_CM
  ctx.strokeRect(-t + OUTLINE_CM / 2, -t + OUTLINE_CM / 2, w + 2 * t - OUTLINE_CM, h + 2 * t - OUTLINE_CM)
}

/** Dark pocket wells topped by a tier-coloured band, gold dividers, and a gold lip along the mouths. */
function drawPockets(ctx: CanvasRenderingContext2D, config: MachineConfig, tiers: readonly Tier[]) {
  const { board, pocketDepth } = config
  const top = board.height - pocketDepth
  for (const p of config.pockets) {
    ctx.fillStyle = BOARD_COLORS.pocketWell
    ctx.fillRect(p.xMin, top, p.xMax - p.xMin, pocketDepth)
    ctx.fillStyle = TIER_COLORS[tiers[p.id]]
    ctx.fillRect(p.xMin, top, p.xMax - p.xMin, TIER_BAND_CM)
  }
  ctx.fillStyle = BOARD_COLORS.gold
  buildDividers(config).forEach((d) => fillBox(ctx, d))
  ctx.fillStyle = BOARD_COLORS.goldDark
  ctx.fillRect(0, top - 0.15, board.width, 0.3)
}

/** Flat gold pins, each over a dark shadow offset down-right (pixel-art drop shadow). */
function drawPins(ctx: CanvasRenderingContext2D, config: MachineConfig) {
  const r = config.pin.radius
  for (const p of buildPins(config)) {
    ctx.fillStyle = BOARD_COLORS.pinShadow
    ctx.beginPath()
    ctx.arc(p.x + r * 0.6, p.y + r * 0.6, r, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = BOARD_COLORS.pin
    ctx.beginPath()
    ctx.arc(p.x, p.y, r, 0, Math.PI * 2)
    ctx.fill()
  }
}

/**
 * Pocket labels in pixel space (tiny scaled-up fonts render badly): tier kanji, multiplier under it,
 * each with an ink outline so it reads on any tier colour.
 */
function drawLabels(ctx: CanvasRenderingContext2D, config: MachineConfig, scale: number, labels: PocketLabels) {
  const t = config.wallThickness
  ctx.save()
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.lineJoin = 'round'
  ctx.lineWidth = 3
  ctx.strokeStyle = BOARD_COLORS.ink
  ctx.fillStyle = BOARD_COLORS.label
  const outlined = (text: string, x: number, y: number) => {
    ctx.strokeText(text, x, y)
    ctx.fillText(text, x, y)
  }
  for (const c of pocketCentres(config)) {
    const x = (c.x + t) * scale
    const y = (c.y + t) * scale
    ctx.font = `${KANJI_FONT_PX}px ${FONT_JP}`
    outlined(TIER_KANJI[labels.tiers[c.id]], x, y - 6)
    ctx.font = `${MULTIPLIER_FONT_PX}px ${FONT_DIGITS}`
    outlined(labels.multipliers ? labels.multipliers[c.id] : `#${c.id}`, x, y + 14)
  }
  ctx.restore()
}

/**
 * Draws the static board. Works in board units (cm): the context is scaled by `scale` and shifted so
 * the walls (which sit at negative coordinates) are visible. Draw it once into an offscreen canvas and
 * copy that each frame (see PachinkoCanvas).
 */
export function drawBoard(
  ctx: CanvasRenderingContext2D,
  config: MachineConfig,
  scale: number,
  labels: PocketLabels,
) {
  const t = config.wallThickness
  ctx.save()
  ctx.scale(scale, scale)
  ctx.translate(t, t)

  drawFace(ctx, config)
  drawPockets(ctx, config, labels.tiers)
  drawFrame(ctx, config)
  drawPins(ctx, config)

  const { x, y, spreadX } = config.launcher
  ctx.strokeStyle = BOARD_COLORS.launchZone
  ctx.lineWidth = 0.15
  ctx.setLineDash([LAUNCH_DASH_CM, LAUNCH_DASH_CM / 2])
  ctx.beginPath()
  ctx.moveTo(x - spreadX, y)
  ctx.lineTo(x + spreadX, y)
  ctx.stroke()
  ctx.setLineDash([])

  ctx.restore()
  drawLabels(ctx, config, scale, labels)
}

/**
 * Draws the moving balls on top of the board as pixel-art pachinko balls: an ink rim at the ball's
 * radius, a cream body inside it and a white glint at the top left (like sakura-pachinko's ball.png).
 * Uses the same cm → pixel transform as drawBoard (scale, then shift by the wall).
 */
export function drawBalls(
  ctx: CanvasRenderingContext2D,
  balls: readonly BallPosition[],
  config: MachineConfig,
  scale: number,
) {
  const t = config.wallThickness
  const r = config.ball.radius
  const glint = r * 0.4
  ctx.save()
  ctx.scale(scale, scale)
  ctx.translate(t, t)
  for (const ball of balls) {
    ctx.fillStyle = BOARD_COLORS.ballRim
    ctx.beginPath()
    ctx.arc(ball.x, ball.y, r, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = BOARD_COLORS.ball
    ctx.beginPath()
    ctx.arc(ball.x, ball.y, r * 0.72, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = BOARD_COLORS.ballLight
    ctx.fillRect(ball.x - r * 0.45, ball.y - r * 0.45, glint, glint)
  }
  ctx.restore()
}
