/**
 * useRound: runs one round and plays it back in real time.
 *
 * Flow:  start(seed, roundId)   (resolves with the RoundResult once playback ends, or null if it
 *                                 failed or was replaced, so callers never reveal the result early)
 *          → status 'simulating' (UI shows "Simulating…")
 *          → runRound() computes the whole round up front (~1 s)
 *          → status 'playing': a requestAnimationFrame loop advances `tick`
 *            in step with the real clock (120 ticks = 1 second)
 *          → status 'done' once tick reaches the round's endTick
 *
 * The UI reads `tick` + `result` and derives which balls to draw and the tally
 * (see game/playback.ts), so this hook only owns timing and state.
 *
 * Replay controls (`controls`): pause / resume, speed 1× / 4× / 16×, seek to any tick, restart.
 * The whole round is simulated before playback starts, so these only choose which recorded frame
 * to show; the result and its hash never depend on how the round was watched. Reaching the end
 * (by playing or seeking) resolves start() once; after that the round can still be scrubbed.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  DEFAULT_CONFIG,
  initPhysics,
  parseSeed,
  runRound,
  type MachineConfig,
  type RoundResult,
} from '@pachinko/physics'
import { clockTickAt, type PlaybackClock } from '../game/playback'

/** Record every 2nd tick: 120 Hz physics → 60 fps playback. */
export const RECORD_EVERY = 2

export type RoundStatus = 'idle' | 'simulating' | 'playing' | 'done' | 'error'

export interface RoundState {
  readonly status: RoundStatus
  readonly seedHex: string | null
  readonly roundId: bigint | null
  readonly result: RoundResult | null
  /** Current playback tick. */
  readonly tick: number
  /** Playback is paused (the tick stands still). */
  readonly paused: boolean
  /** Playback speed; kept from one round to the next. */
  readonly speed: ReplaySpeed
  readonly error: string | null
}

export type ReplaySpeed = 1 | 4 | 16

export interface ReplayControls {
  pause(): void
  /** Plays on; from the start again if the round is at its end. */
  resume(): void
  setSpeed(speed: ReplaySpeed): void
  /** Jumps to `tick` (clamped to the round), keeping play / pause as it was. */
  seek(tick: number): void
  /** Back to tick 0, playing. */
  restart(): void
}

const INITIAL_STATE: RoundState = {
  status: 'idle',
  seedHex: null,
  roundId: null,
  result: null,
  tick: 0,
  paused: false,
  speed: 1,
  error: null,
}

/** Lets the browser paint (e.g. the "Simulating…" label) before heavy work. */
function nextPaint(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)))
}

export function useRound(config: MachineConfig = DEFAULT_CONFIG) {
  const [state, setState] = useState<RoundState>(INITIAL_STATE)
  const frameRequest = useRef<number | null>(null)
  // Incremented on every start(): a slow, older start() that finishes later
  // sees a different number and quietly gives up instead of overwriting.
  const runId = useRef(0)

  // Resolves the running start() when its playback is cut short (null) or ends (the result).
  const finishPlayback = useRef<((result: RoundResult | null) => void) | null>(null)
  // The round being shown and its replay clock (see game/playback.ts).
  const shown = useRef<RoundResult | null>(null)
  const clock = useRef<PlaybackClock>({ baseTick: 0, baseMs: 0, speed: 1, paused: false })
  const hz = config.timing.tickHz

  const cancelFrame = useCallback(() => {
    if (frameRequest.current !== null) cancelAnimationFrame(frameRequest.current)
    frameRequest.current = null
  }, [])

  const stopAnimation = useCallback(() => {
    cancelFrame()
    shown.current = null
    finishPlayback.current?.(null)
    finishPlayback.current = null
  }, [cancelFrame])

  // Stop the animation loop if the component using this hook goes away.
  useEffect(() => stopAnimation, [stopAnimation])

  /** Shows `tick` of the current round; at the end, resolves start() (once). */
  const show = useCallback((tick: number) => {
    const result = shown.current
    if (!result) return
    const finished = tick >= result.endTick
    setState((s) => ({ ...s, tick, status: finished ? 'done' : 'playing' }))
    if (finished) {
      finishPlayback.current?.(result)
      finishPlayback.current = null
    }
  }, [])

  /** Runs the animation loop until the end or a pause (no second loop if one is running). */
  const runLoop = useCallback(() => {
    if (frameRequest.current !== null) return
    const step = (now: number) => {
      frameRequest.current = null
      const result = shown.current
      if (!result || clock.current.paused) return
      const tick = Math.min(clockTickAt(clock.current, now, hz), result.endTick)
      show(tick)
      if (tick < result.endTick) frameRequest.current = requestAnimationFrame(step)
    }
    frameRequest.current = requestAnimationFrame(step)
  }, [hz, show])

  /** The tick showing right now (the clock, capped at the round's end). */
  const tickNow = useCallback(
    (now: number) => Math.min(clockTickAt(clock.current, now, hz), shown.current?.endTick ?? 0),
    [hz],
  )

  const controls: ReplayControls = useMemo(
    () => ({
      pause() {
        if (!shown.current || clock.current.paused) return
        const now = performance.now()
        clock.current = { ...clock.current, baseTick: tickNow(now), baseMs: now, paused: true }
        cancelFrame()
        setState((s) => ({ ...s, tick: clock.current.baseTick, paused: true }))
      },
      resume() {
        const result = shown.current
        if (!result) return
        const now = performance.now()
        const at = tickNow(now)
        const from = at >= result.endTick ? 0 : at
        clock.current = { ...clock.current, baseTick: from, baseMs: now, paused: false }
        setState((s) => ({ ...s, paused: false }))
        show(from)
        runLoop()
      },
      setSpeed(speed) {
        const now = performance.now()
        clock.current = { ...clock.current, baseTick: tickNow(now), baseMs: now, speed }
        setState((s) => ({ ...s, speed }))
      },
      seek(tick) {
        const result = shown.current
        if (!result) return
        const to = Math.max(0, Math.min(Math.round(tick), result.endTick))
        clock.current = { ...clock.current, baseTick: to, baseMs: performance.now() }
        show(to)
        if (!clock.current.paused && to < result.endTick) runLoop()
      },
      restart() {
        if (!shown.current) return
        clock.current = { ...clock.current, baseTick: 0, baseMs: performance.now(), paused: false }
        setState((s) => ({ ...s, paused: false }))
        show(0)
        runLoop()
      },
    }),
    [cancelFrame, runLoop, show, tickNow],
  )

  const start = useCallback(
    async (seedHex: string, roundId: bigint): Promise<RoundResult | null> => {
      stopAnimation()
      const myRun = ++runId.current
      setState((s) => ({ ...INITIAL_STATE, speed: s.speed, status: 'simulating', seedHex, roundId }))

      let result: RoundResult
      try {
        await initPhysics()
        await nextPaint()
        if (myRun !== runId.current) return null
        result = runRound(parseSeed(seedHex), roundId, config, { recordEvery: RECORD_EVERY })
      } catch (err) {
        console.error('useRound: simulation failed', err)
        const message = err instanceof Error ? err.message : String(err)
        setState((s) => ({ ...s, status: 'error', error: `Simulation failed: ${message}` }))
        return null
      }
      if (myRun !== runId.current) return null

      // Playback: the replay clock maps wall-clock time since now to a simulation tick.
      shown.current = result
      clock.current = { baseTick: 0, baseMs: performance.now(), speed: clock.current.speed, paused: false }
      setState((s) => ({ ...s, status: 'playing', result, tick: 0, paused: false }))
      return new Promise<RoundResult | null>((resolve) => {
        finishPlayback.current = resolve
        runLoop()
      })
    },
    [config, stopAnimation, runLoop],
  )

  return { state, start, controls }
}
