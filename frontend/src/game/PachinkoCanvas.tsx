/**
 * The machine on screen: the board, the balls of the current frame, and the effects around them.
 *
 *   static layer   drawBoard → offscreen canvas, redrawn only when size / pay table / fonts change
 *   every frame    copy static layer → pocket glow → trails → balls → sparks → score displays
 *   sounds         a chime for each ball that landed since the last frame, a fanfare at the end
 *
 * Everything comes from the round's result and the current tick (see ./effects.ts), so the effects
 * replay exactly with the round; nothing here affects the physics or the result.
 */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { MachineConfig, RoundResult } from '@pachinko/physics'
import { RECORD_EVERY } from '../hooks/useRound'
import { boardPixelSize, drawBalls, drawBoard, type PocketLabels } from './drawBoard'
import { drawParticles, drawPocketGlow, drawScoreDisplays, drawTrails } from './drawEffects'
import { landedBetween, landingEvents, liveScore, particlesFor, pocketGlow, trailFor } from './effects'
import { frameIndexAt } from './playback'
import { formatMultiplier, pocketTiers, type PayTable } from './payTable'
import { installAudioUnlock, isMuted, playFanfare, playLanding, setMuted, subscribeMuted, unlockAudio } from './sound'
import { BOARD_COLORS, FONT_DIGITS, FONT_JP } from './theme'

interface Props {
  config: MachineConfig
  /** The round being played (null = just the board). */
  result?: RoundResult | null
  /** Current simulation tick of the playback. */
  tick?: number
  /** House multipliers and bet, for pocket labels and the win display (null = unknown). */
  payTable?: PayTable | null
  /** Pixels per centimetre. */
  scale?: number
}

const DEFAULT_SCALE = 10
/** Frames of trail behind each ball (one frame = RECORD_EVERY ticks). */
const TRAIL_FRAMES = 4
/** At most this many landing chimes per animation frame, so a burst of landings stays musical. */
const MAX_CHIMES_PER_FRAME = 3

const REDUCED_MOTION = '(prefers-reduced-motion: reduce)'

function motionQuery(): MediaQueryList | null {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia(REDUCED_MOTION)
    : null
}

function subscribeMotion(onChange: () => void): () => void {
  const query = motionQuery()
  query?.addEventListener('change', onChange)
  return () => query?.removeEventListener('change', onChange)
}

const prefersReducedMotion = () => motionQuery()?.matches ?? false

/**
 * True once the board's pixel fonts (DotGothic16, VT323) have loaded. The pocket labels live in the
 * cached static layer, so it must be redrawn then; until that (or offline) the fallback fonts show.
 */
function useFontsReady(): boolean {
  const [ready, setReady] = useState(false)
  useEffect(() => {
    const fonts = typeof document !== 'undefined' ? document.fonts : undefined
    if (!fonts?.load) return
    let live = true
    Promise.all([fonts.load(`20px ${FONT_JP}`, '中'), fonts.load(`28px ${FONT_DIGITS}`)])
      .catch(() => undefined)
      .then(() => {
        if (live) setReady(true)
      })
    return () => {
      live = false
    }
  }, [])
  return ready
}

/** The static board drawn once at device resolution, plus what it was drawn for. */
interface StaticLayer {
  readonly key: string
  readonly canvas: HTMLCanvasElement
}

export function PachinkoCanvas({ config, result = null, tick = 0, payTable = null, scale = DEFAULT_SCALE }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const staticLayer = useRef<StaticLayer | null>(null)
  const size = boardPixelSize(config, scale)
  const reducedMotion = useSyncExternalStore(subscribeMotion, prefersReducedMotion, () => false)
  const muted = useSyncExternalStore(subscribeMuted, isMuted, isMuted)
  const fontsReady = useFontsReady()

  const labels: PocketLabels = useMemo(
    () => ({
      tiers: pocketTiers(config, payTable),
      multipliers: payTable ? payTable.multipliersBps.map(formatMultiplier) : null,
    }),
    [config, payTable],
  )

  useEffect(installAudioUnlock, [])

  // Draw the frame.
  useEffect(() => {
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) {
      console.error('PachinkoCanvas: 2D canvas is not available in this browser')
      return
    }
    // Draw at device resolution (e.g. 2× on Retina) so pins and balls stay sharp,
    // while the CSS size below keeps the on-screen size the same.
    const dpr = window.devicePixelRatio || 1
    const pixelWidth = Math.round(size.width * dpr)
    const pixelHeight = Math.round(size.height * dpr)
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      canvas.width = pixelWidth
      canvas.height = pixelHeight
    }

    // Static layer: rebuilt only when what it shows changes.
    const key = `${pixelWidth}x${pixelHeight}|${labels.tiers.join()}|${labels.multipliers?.join() ?? ''}|${fontsReady}`
    if (staticLayer.current?.key !== key) {
      const layer = document.createElement('canvas')
      layer.width = pixelWidth
      layer.height = pixelHeight
      const layerCtx = layer.getContext('2d')
      if (layerCtx) {
        layerCtx.setTransform(dpr, 0, 0, dpr, 0, 0)
        layerCtx.fillStyle = BOARD_COLORS.background
        layerCtx.fillRect(0, 0, size.width, size.height)
        drawBoard(layerCtx, config, scale, labels)
      }
      staticLayer.current = { key, canvas: layer }
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.drawImage(staticLayer.current.canvas, 0, 0, size.width, size.height)
    if (!result) {
      drawScoreDisplays(ctx, config, scale, null)
      return
    }

    const frameIndex = frameIndexAt(tick, RECORD_EVERY, result.frames.length)
    const balls = frameIndex >= 0 ? result.frames[frameIndex].balls : []
    const events = landingEvents(result.outcomes, result.landedAtTick, tick)
    const glow = pocketGlow(events, config.pockets.length).map((g) => (reducedMotion ? g * 0.5 : g))
    drawPocketGlow(ctx, config, scale, glow, labels.tiers)
    if (!reducedMotion) {
      drawTrails(ctx, config, scale, balls.map((b) => trailFor(result.frames, frameIndex, b.id, TRAIL_FRAMES)))
    }
    drawBalls(ctx, balls, config, scale)
    if (!reducedMotion) {
      const mouthY = config.board.height - config.pocketDepth
      const particles = events.flatMap((e) => {
        const pocket = config.pockets[e.pocket]
        const origin = { x: (pocket.xMin + pocket.xMax) / 2, y: mouthY }
        return particlesFor(e, origin, labels.tiers[e.pocket], config)
      })
      drawParticles(ctx, config, scale, particles)
    }
    drawScoreDisplays(ctx, config, scale, liveScore(result.outcomes, result.landedAtTick, tick, payTable))
  }, [config, result, tick, payTable, scale, size.width, size.height, labels, reducedMotion, fontsReady])

  // Sounds: chimes for balls that landed since the previous frame, a fanfare once all are down.
  const heard = useRef<{ result: RoundResult | null; tick: number }>({ result: null, tick: 0 })
  useEffect(() => {
    const previous = heard.current
    heard.current = { result, tick }
    if (!result || previous.result !== result || tick <= previous.tick) return
    landedBetween(result.landedAtTick, previous.tick, tick)
      .slice(0, MAX_CHIMES_PER_FRAME)
      .forEach((ballId) => {
        const pocket = result.outcomes[ballId]
        playLanding(pocket, labels.tiers[pocket])
      })
    if (previous.tick < result.endTick && tick >= result.endTick) {
      playFanfare(result.outcomes.some((pocket) => pocket >= 0 && labels.tiers[pocket] === 'large'))
    }
  }, [result, tick, labels])

  return (
    <div className="machine">
      <canvas
        ref={canvasRef}
        className="pachinko-canvas"
        style={{ width: size.width, height: size.height }}
        aria-label={`Pachinko board, ${config.pockets.length} pockets`}
      />
      <button
        type="button"
        className="sound-toggle"
        aria-label="Sound"
        aria-pressed={!muted}
        onClick={() => {
          unlockAudio()
          setMuted(!muted)
        }}
      >
        音 {muted ? 'off' : 'on'}
      </button>
    </div>
  )
}
