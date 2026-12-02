/**
 * Paints machine pachinko-v0.2.0 (the Sakura shrine board) and the moving balls. Pure drawing over a 2D
 * context, in the machine's own units (1 unit = 1 art pixel), scaled by `scale`. Every wall, pin, kicker,
 * spinner and pocket comes from @pachinko/physics, so what you see is exactly what the simulation uses.
 * A plain drawing in the Sakura palette (colours and fonts: ./theme.ts); the art comes in a later step.
 */
import { pocketCentres, spinnerAngle, type BallPosition, type MachineConfig } from '@pachinko/physics'
import { TIER_KANJI, type Tier } from './payTable'
import { BOARD_COLORS, FONT_DIGITS, FONT_JP, TIER_COLORS } from './theme'

const KANJI_FONT_PX = 20
const MULTIPLIER_FONT_PX = 18
/** Height of the pocket band under the exit line (units). */
export const POCKET_BAND = 16
const STAR_CELL = 6
const LAUNCH_DASH = 3

/** What the pockets show: a tier per pocket, and its multiplier label (e.g. `×2`) when known. */
export interface PocketLabels {
  readonly tiers: readonly Tier[]
  /** One per pocket, or null when there is no pay table (the pocket number is shown instead). */
  readonly multipliers: readonly string[] | null
}

/** Canvas size in CSS pixels for a given scale (pixels per board unit). */
export function boardPixelSize(config: MachineConfig, scale: number) {
  return { width: config.board.width * scale, height: config.board.height * scale }
}

function circle(ctx: CanvasRenderingContext2D, x: number, y: number, r: number) {
  ctx.beginPath()
  ctx.arc(x, y, r, 0, Math.PI * 2)
  ctx.fill()
}

/** Night-sky face with a fixed grid of star dots, and the push zones as faint panels. */
function drawFace(ctx: CanvasRenderingContext2D, config: MachineConfig) {
  const { width: w, height: h } = config.board
  ctx.fillStyle = BOARD_COLORS.face
  ctx.fillRect(0, 0, w, h)
  const cols = Math.ceil(w / STAR_CELL)
  for (let row = 0; row * STAR_CELL < h; row++) {
    for (let col = 0; col < cols; col++) {
      const n = row * cols + col
      const star = n % 7 === 3
      const size = star ? 0.9 : 0.6
      ctx.fillStyle = star ? BOARD_COLORS.faceStar : BOARD_COLORS.faceDot
      ctx.fillRect(col * STAR_CELL + ((n * 37) % 10) / 2, row * STAR_CELL + ((n * 53) % 10) / 2, size, size)
    }
  }
  ctx.fillStyle = 'rgba(232, 184, 74, 0.08)'
  for (const z of config.zones) ctx.fillRect(z.x, z.y, z.width, z.height)
}

/** Dark wells under the exit line, a tier-coloured strip on top, gold dividers and lip. */
function drawPockets(ctx: CanvasRenderingContext2D, config: MachineConfig, tiers: readonly Tier[]) {
  const y = config.exitY
  for (const p of config.pockets) {
    ctx.fillStyle = BOARD_COLORS.pocketWell
    ctx.fillRect(p.xMin, y, p.xMax - p.xMin, POCKET_BAND)
    ctx.fillStyle = TIER_COLORS[tiers[p.id]]
    ctx.fillRect(p.xMin, y, p.xMax - p.xMin, 1.5)
  }
  ctx.fillStyle = BOARD_COLORS.gold
  for (const p of config.pockets.slice(1)) ctx.fillRect(p.xMin - 0.4, y, 0.8, POCKET_BAND)
  ctx.fillStyle = BOARD_COLORS.goldDark
  ctx.fillRect(0, y - 0.5, config.board.width, 1)
}

/** Walls and rails: an ink line under a vermilion one, through the physics points. */
function drawWalls(ctx: CanvasRenderingContext2D, config: MachineConfig) {
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'
  for (const wall of config.walls) {
    ctx.beginPath()
    wall.points.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)))
    ctx.strokeStyle = BOARD_COLORS.ink
    ctx.lineWidth = 2.6
    ctx.stroke()
    ctx.strokeStyle = BOARD_COLORS.lacquer
    ctx.lineWidth = 1.4
    ctx.stroke()
  }
}

/** Gold pins (the bell bodies too) over a dark drop shadow; red kickers with an ink rim; bell rings. */
function drawPinsAndKickers(ctx: CanvasRenderingContext2D, config: MachineConfig) {
  for (const p of config.pins) {
    ctx.fillStyle = BOARD_COLORS.pinShadow
    circle(ctx, p.x + 0.4, p.y + 0.4, p.r)
    ctx.fillStyle = BOARD_COLORS.pin
    circle(ctx, p.x, p.y, p.r)
  }
  for (const k of config.kickers) {
    ctx.fillStyle = BOARD_COLORS.ink
    circle(ctx, k.x, k.y, k.r + 0.6)
    ctx.fillStyle = BOARD_COLORS.lacquer
    circle(ctx, k.x, k.y, k.r)
  }
  ctx.strokeStyle = BOARD_COLORS.goldDark
  ctx.lineWidth = 0.4
  ctx.setLineDash([1, 1])
  for (const b of config.bells) {
    ctx.beginPath()
    ctx.arc(b.x, b.y, b.ringRadius, 0, Math.PI * 2)
    ctx.stroke()
  }
  ctx.setLineDash([])
}

/** Pocket labels in pixel space (tiny scaled-up fonts render badly): tier kanji over the multiplier, ink-outlined. */
function drawLabels(ctx: CanvasRenderingContext2D, config: MachineConfig, scale: number, labels: PocketLabels) {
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
    const x = c.x * scale
    const y = c.y * scale
    ctx.font = `${KANJI_FONT_PX}px ${FONT_JP}`
    outlined(TIER_KANJI[labels.tiers[c.id]], x, y - 10)
    ctx.font = `${MULTIPLIER_FONT_PX}px ${FONT_DIGITS}`
    outlined(labels.multipliers ? labels.multipliers[c.id] : `#${c.id}`, x, y + 14)
  }
  ctx.restore()
}

/**
 * Draws the static board (everything except spinners and balls). Draw it once into an offscreen canvas
 * and copy that each frame (see PachinkoCanvas).
 */
export function drawBoard(ctx: CanvasRenderingContext2D, config: MachineConfig, scale: number, labels: PocketLabels) {
  ctx.save()
  ctx.scale(scale, scale)
  drawFace(ctx, config)
  drawPockets(ctx, config, labels.tiers)
  drawWalls(ctx, config)
  drawPinsAndKickers(ctx, config)

  const { x, y, spreadX } = config.launcher
  ctx.strokeStyle = BOARD_COLORS.launchZone
  ctx.lineWidth = 0.5
  ctx.setLineDash([LAUNCH_DASH, LAUNCH_DASH / 2])
  ctx.beginPath()
  ctx.moveTo(x - spreadX, y)
  ctx.lineTo(x + spreadX, y)
  ctx.stroke()
  ctx.setLineDash([])
  ctx.restore()
  drawLabels(ctx, config, scale, labels)
}

/** The spinners at `tick`, each turned to its physics angle (ω · tick · dt): hub and arms. */
export function drawSpinners(ctx: CanvasRenderingContext2D, config: MachineConfig, scale: number, tick: number) {
  ctx.save()
  ctx.scale(scale, scale)
  for (const s of config.spinners) {
    ctx.save()
    ctx.translate(s.x, s.y)
    ctx.rotate(spinnerAngle(s, tick, config.timing.tickHz))
    ctx.fillStyle = s.sprite === 'taiko' ? BOARD_COLORS.lacquer : TIER_COLORS.small
    for (const arm of s.arms) {
      ctx.save()
      ctx.translate(arm.x, arm.y)
      ctx.rotate(arm.angle)
      ctx.fillRect(-arm.halfLength, -arm.halfWidth, arm.halfLength * 2, arm.halfWidth * 2)
      ctx.restore()
    }
    ctx.fillStyle = BOARD_COLORS.gold
    circle(ctx, 0, 0, s.hubRadius)
    ctx.restore()
  }
  ctx.restore()
}

/**
 * Draws the moving balls as pixel-art pachinko balls: an ink rim at the ball's radius, a cream body
 * inside it and a white glint at the top left. Same units as drawBoard.
 */
export function drawBalls(
  ctx: CanvasRenderingContext2D,
  balls: readonly BallPosition[],
  config: MachineConfig,
  scale: number,
) {
  const r = config.ball.radius
  const glint = r * 0.4
  ctx.save()
  ctx.scale(scale, scale)
  for (const ball of balls) {
    ctx.fillStyle = BOARD_COLORS.ballRim
    circle(ctx, ball.x, ball.y, r)
    ctx.fillStyle = BOARD_COLORS.ball
    circle(ctx, ball.x, ball.y, r * 0.72)
    ctx.fillStyle = BOARD_COLORS.ballLight
    ctx.fillRect(ball.x - r * 0.45, ball.y - r * 0.45, glint, glint)
  }
  ctx.restore()
}
