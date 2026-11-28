/**
 * Paints the machine: the static board (cabinet, face, pins, pockets) and the moving balls.
 * Pure drawing over a 2D context; the geometry comes from @pachinko/physics, so what you see is exactly
 * what the simulation uses. Only the look lives here (colours: ./theme.ts).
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
import { BOARD_COLORS, TIER_COLORS } from './theme'

const KANJI_FONT_PX = 22
const MULTIPLIER_FONT_PX = 12
const LAUNCH_DASH_CM = 0.6
/** Gold trim along the inside of the lacquer frame (board units, cm). */
const TRIM_CM = 0.25
/** Radius of one wave in the seigaiha pattern (cm). */
const WAVE_CM = 2.4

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

/** Ivory face with a soft vignette and a faint seigaiha (overlapping waves) pattern. */
function drawFace(ctx: CanvasRenderingContext2D, config: MachineConfig) {
  const { width: w, height: h } = config.board
  const face = ctx.createRadialGradient(w / 2, h * 0.4, w * 0.1, w / 2, h / 2, Math.max(w, h) * 0.75)
  face.addColorStop(0, BOARD_COLORS.face)
  face.addColorStop(1, BOARD_COLORS.faceEdge)
  ctx.fillStyle = face
  ctx.fillRect(0, 0, w, h)

  ctx.save()
  ctx.beginPath()
  ctx.rect(0, 0, w, h)
  ctx.clip()
  ctx.strokeStyle = BOARD_COLORS.pattern
  ctx.lineWidth = 0.12
  for (let row = 0, y = 0; y < h + WAVE_CM; row++, y += WAVE_CM / 2) {
    const shift = row % 2 === 0 ? 0 : WAVE_CM
    for (let x = -WAVE_CM + shift; x < w + WAVE_CM; x += WAVE_CM * 2) {
      for (const r of [WAVE_CM, WAVE_CM * 0.66, WAVE_CM * 0.33]) {
        ctx.beginPath()
        ctx.arc(x, y, r, Math.PI, Math.PI * 2)
        ctx.stroke()
      }
    }
  }
  ctx.restore()
}

/** Red lacquer walls with a gold trim line on the inside edge. */
function drawFrame(ctx: CanvasRenderingContext2D, config: MachineConfig) {
  const { width: w, height: h } = config.board
  const t = config.wallThickness
  const lacquer = ctx.createLinearGradient(-t, 0, w + t, 0)
  lacquer.addColorStop(0, BOARD_COLORS.lacquerDark)
  lacquer.addColorStop(0.5, BOARD_COLORS.lacquer)
  lacquer.addColorStop(1, BOARD_COLORS.lacquerDark)
  ctx.fillStyle = lacquer
  buildWalls(config).forEach((wall) => fillBox(ctx, wall))

  ctx.strokeStyle = BOARD_COLORS.gold
  ctx.lineWidth = TRIM_CM
  ctx.strokeRect(-TRIM_CM / 2, -TRIM_CM / 2, w + TRIM_CM, h + TRIM_CM)
}

/** Tier-coloured pocket wells with gold dividers, and a gold lip along the pocket mouths. */
function drawPockets(ctx: CanvasRenderingContext2D, config: MachineConfig, tiers: readonly Tier[]) {
  const { board, pocketDepth } = config
  const top = board.height - pocketDepth
  for (const p of config.pockets) {
    const well = ctx.createLinearGradient(0, top, 0, board.height)
    well.addColorStop(0, TIER_COLORS[tiers[p.id]])
    well.addColorStop(1, BOARD_COLORS.lacquerDark)
    ctx.fillStyle = well
    ctx.fillRect(p.xMin, top, p.xMax - p.xMin, pocketDepth)
  }
  ctx.fillStyle = BOARD_COLORS.gold
  buildDividers(config).forEach((d) => fillBox(ctx, d))
  ctx.fillRect(0, top - 0.15, board.width, 0.3)
}

/** Brass pins: a soft shadow, then a radial highlight towards the top-left. */
function drawPins(ctx: CanvasRenderingContext2D, config: MachineConfig) {
  const r = config.pin.radius
  for (const p of buildPins(config)) {
    ctx.fillStyle = BOARD_COLORS.pinShadow
    ctx.beginPath()
    ctx.arc(p.x + r * 0.5, p.y + r * 0.6, r, 0, Math.PI * 2)
    ctx.fill()

    const brass = ctx.createRadialGradient(p.x - r * 0.4, p.y - r * 0.4, r * 0.1, p.x, p.y, r)
    brass.addColorStop(0, BOARD_COLORS.pinLight)
    brass.addColorStop(1, BOARD_COLORS.pin)
    ctx.fillStyle = brass
    ctx.beginPath()
    ctx.arc(p.x, p.y, r, 0, Math.PI * 2)
    ctx.fill()
  }
}

/** Pocket labels in pixel space (tiny scaled-up fonts render badly): tier kanji, multiplier under it. */
function drawLabels(ctx: CanvasRenderingContext2D, config: MachineConfig, scale: number, labels: PocketLabels) {
  const t = config.wallThickness
  ctx.save()
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.shadowColor = BOARD_COLORS.labelShadow
  ctx.shadowBlur = 3
  ctx.fillStyle = BOARD_COLORS.label
  for (const c of pocketCentres(config)) {
    const x = (c.x + t) * scale
    const y = (c.y + t) * scale
    ctx.font = `bold ${KANJI_FONT_PX}px "Hiragino Mincho ProN", "Yu Mincho", "Noto Serif CJK JP", serif`
    ctx.fillText(TIER_KANJI[labels.tiers[c.id]], x, y - 8)
    ctx.font = `bold ${MULTIPLIER_FONT_PX}px system-ui, sans-serif`
    ctx.fillText(labels.multipliers ? labels.multipliers[c.id] : `#${c.id}`, x, y + 13)
  }
  ctx.restore()
}

/**
 * Draws the static board. Works in board units (cm): the context is scaled by `scale` and shifted so
 * the walls (which sit at negative coordinates) are visible. Expensive (gradients, pattern): draw it
 * once into an offscreen canvas and copy that each frame (see PachinkoCanvas).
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
 * Draws the moving balls on top of the board as chrome spheres.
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
  ctx.save()
  ctx.scale(scale, scale)
  ctx.translate(t, t)
  for (const ball of balls) {
    const chrome = ctx.createRadialGradient(ball.x - r * 0.35, ball.y - r * 0.4, r * 0.05, ball.x, ball.y, r)
    chrome.addColorStop(0, BOARD_COLORS.ballLight)
    chrome.addColorStop(0.45, BOARD_COLORS.ball)
    chrome.addColorStop(1, BOARD_COLORS.ballDark)
    ctx.fillStyle = chrome
    ctx.beginPath()
    ctx.arc(ball.x, ball.y, r, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.restore()
}
