/**
 * Draws the moving layer's extras over the board: pocket glow, ball trails, landing sparks and the two
 * score displays at the top. Inputs come from ./effects.ts; this file only paints.
 */
import type { MachineConfig } from '@pachinko/physics'
import { POCKET_BAND } from './drawBoard'
import { formatSui, type LiveScore, type Particle } from './effects'
import type { Tier } from './payTable'
import { BOARD_COLORS, FONT_DIGITS, FONT_JP, TIER_COLORS } from './theme'

// Board units: the two LCDs sit in the bottom corners under the pockets, as on the Sakura board.
const DISPLAY = { x: 8, y: 168, width: 38, height: 24 }
const DISPLAY_LABEL_PX = 12
const DISPLAY_VALUE_PX = 28

/** Runs `draw` in board units, like drawBoard. */
function inBoardSpace(ctx: CanvasRenderingContext2D, scale: number, draw: () => void) {
  ctx.save()
  ctx.scale(scale, scale)
  draw()
  ctx.restore()
}

/** Lights up pockets that just caught a ball; `glow` is 0..1 per pocket. */
export function drawPocketGlow(
  ctx: CanvasRenderingContext2D,
  config: MachineConfig,
  scale: number,
  glow: readonly number[],
  tiers: readonly Tier[],
) {
  const top = config.exitY
  inBoardSpace(ctx, scale, () => {
    for (const p of config.pockets) {
      const g = glow[p.id]
      if (g <= 0) continue
      ctx.globalAlpha = g * (tiers[p.id] === 'large' ? 0.75 : 0.5)
      ctx.fillStyle = BOARD_COLORS.ballLight
      ctx.fillRect(p.xMin, top, p.xMax - p.xMin, POCKET_BAND)
      ctx.globalAlpha = g
      ctx.fillStyle = TIER_COLORS[tiers[p.id]]
      ctx.fillRect(p.xMin, top - 0.4, p.xMax - p.xMin, 0.4)
    }
    ctx.globalAlpha = 1
  })
}

/** Fading ghosts behind each ball; each trail is oldest-first. */
export function drawTrails(
  ctx: CanvasRenderingContext2D,
  config: MachineConfig,
  scale: number,
  trails: readonly (readonly { readonly x: number; readonly y: number }[])[],
) {
  const r = config.ball.radius
  inBoardSpace(ctx, scale, () => {
    for (const trail of trails) {
      trail.forEach((point, i) => {
        const strength = (i + 1) / (trail.length + 1)
        ctx.fillStyle = `rgba(${BOARD_COLORS.trail}, ${0.35 * strength})`
        ctx.beginPath()
        ctx.arc(point.x, point.y, r * (0.45 + 0.4 * strength), 0, Math.PI * 2)
        ctx.fill()
      })
    }
  })
}

/** Gold sparks from landings. */
export function drawParticles(
  ctx: CanvasRenderingContext2D,
  _config: MachineConfig, // kept so every effect painter takes the same arguments
  scale: number,
  particles: readonly Particle[],
) {
  inBoardSpace(ctx, scale, () => {
    for (const p of particles) {
      ctx.fillStyle = `rgba(${BOARD_COLORS.spark}, ${p.alpha})`
      ctx.beginPath()
      ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2)
      ctx.fill()
    }
  })
}

/** One Sakura LCD: black panel, gold border with an ink outline, label over pixel digits. `left` is in board units. */
function drawDisplay(
  ctx: CanvasRenderingContext2D,
  scale: number,
  left: number,
  label: string,
  value: string,
  lit: boolean,
) {
  const x = Math.round(left * scale)
  const y = Math.round(DISPLAY.y * scale)
  const w = Math.round(DISPLAY.width * scale)
  const h = Math.round(DISPLAY.height * scale)
  ctx.fillStyle = BOARD_COLORS.ink
  ctx.fillRect(x - 2, y - 2, w + 4, h + 4)
  ctx.fillStyle = BOARD_COLORS.display
  ctx.fillRect(x, y, w, h)
  ctx.strokeStyle = BOARD_COLORS.displayBorder
  ctx.lineWidth = 2
  ctx.strokeRect(x + 1, y + 1, w - 2, h - 2)

  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = BOARD_COLORS.displayDim
  ctx.font = `${DISPLAY_LABEL_PX}px ${FONT_JP}`
  ctx.fillText(label, x + w / 2, y + h * 0.28)
  ctx.fillStyle = lit ? BOARD_COLORS.displayText : BOARD_COLORS.displayDim
  ctx.font = `${DISPLAY_VALUE_PX}px ${FONT_DIGITS}`
  ctx.fillText(value, x + w / 2, y + h * 0.66)
}

/** Balls landed (top left) and winnings so far (top right), drawn in pixel space. */
export function drawScoreDisplays(
  ctx: CanvasRenderingContext2D,
  config: MachineConfig,
  scale: number,
  score: LiveScore | null,
) {
  ctx.save()
  const balls = score ? `${score.landed}/${score.total}` : `0/${config.timing.ballsPerRound}`
  drawDisplay(ctx, scale, DISPLAY.x, '玉 BALLS', balls, score !== null)
  const win = score?.winMist != null ? formatSui(score.winMist) : '—'
  const right = config.board.width - DISPLAY.x - DISPLAY.width
  drawDisplay(ctx, scale, right, '勝 WIN (SUI)', win, (score?.winMist ?? 0n) > 0n)
  ctx.restore()
}
