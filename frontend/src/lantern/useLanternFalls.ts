/**
 * Runs Lantern Falls in real time for the Play tab: either the arcade (free credits, Space to
 * launch) or "Watch a 100-ball round" (a seeded physics v2 round, scored with the on-chain rules).
 * Physics ticks at 120 Hz (4× in test mode / fast-forward); the 3D view pulls the latest frame
 * through `read()` and the HUD re-renders about ten times a second, or at once on a banner.
 *
 * `watchSeed(seed, round)` plays a given round (Verify / "replay any seed" for v2 rounds); `onRoundEnd`
 * reports each watched round's end: its result hash, or null when it was left before the balls landed.
 *
 * Keys (as in the Godot game), only while `active` and not typing in a field:
 * Space launch (hold = auto-fire) · ↑/↓ bet · R new game · T test mode · H clear landing stats.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  LANTERN_FALLS_CONFIG,
  createRoundRunnerV2,
  createScorer,
  initPhysics,
  parseSeed,
  payRulesFor,
  randomSeedHex,
  type FrameV2,
  type PatternHit,
  type RoundRunnerV2,
  type Scorer,
} from '@pachinko/physics'
import { playFanfare, playMarble, playPattern, playStorm } from '../game/sound'
import { createArcade, type Arcade, type ArcadeState, type Banner } from './arcade'
import type { ViewInput } from './LanternFallsView'

const CONFIG = LANTERN_FALLS_CONFIG
const TICK_MS = 1000 / CONFIG.timing.tickHz
/** Catch-up limit per animation frame, so a slow frame never snowballs. */
const MAX_TICKS_PER_FRAME = 48
const HUD_EVERY_MS = 100
const FAST = 4

export type GameMode = 'arcade' | 'round'

export interface RoundWatch {
  readonly seedHex: string
  readonly roundId: bigint
  readonly balls: number
  readonly launched: number
  readonly landed: number
  readonly lost: number
  readonly storm: boolean
  readonly lanterns: number
  readonly storms: number
  /** Winnings so far, as a multiple of the round's bet (on-chain rules, provisional jackpot). */
  readonly winMultiple: number
  /** Latest patterns first (at most 6). */
  readonly patterns: readonly PatternHit[]
  readonly done: boolean
  readonly resultHash: string | null
}

export interface ShownBanner extends Banner {
  /** Changes for every new banner (React key). */
  readonly id: number
}

/** A watched round ended: `resultHash` null = it was left (new round, back to arcade) before it finished. */
export interface RoundEnd {
  readonly seedHex: string
  readonly roundId: bigint
  readonly resultHash: string | null
  /** The `tag` given to `watchSeed` (null for rounds started from the panel). */
  readonly tag: number | null
}

export interface LanternOptions {
  readonly onRoundEnd?: (end: RoundEnd) => void
}

export interface LanternGame {
  readonly ready: boolean
  readonly error: string | null
  readonly mode: GameMode
  readonly arcade: ArcadeState | null
  readonly round: RoundWatch | null
  readonly banner: ShownBanner | null
  /** Current speed: 1, or 4 in test mode / fast-forward. */
  readonly speed: number
  readonly read: () => ViewInput
  readonly actions: {
    trigger(held: boolean): void
    bet(delta: number): void
    reset(): void
    toggleTest(): void
    clearStats(): void
    watchRound(): void
    /** Plays this seed + round id (64 hex chars); `tag` comes back in its `RoundEnd`. */
    watchSeed(seedHex: string, roundId: bigint, tag?: number): void
    backToArcade(): void
    toggleFast(): void
  }
}

interface Watching {
  runner: RoundRunnerV2
  scorer: Scorer
  seedHex: string
  roundId: bigint
  tag: number | null
  landed: number
  lost: number
  patterns: PatternHit[]
  resultHash: string | null
}

const isTyping = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName))

function randomSeed(): Uint8Array {
  return globalThis.crypto.getRandomValues(new Uint8Array(32))
}

export function useLanternFalls(active: boolean, options: LanternOptions = {}): LanternGame {
  const [ready, setReady] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [mode, setMode] = useState<GameMode>('arcade')
  const [fast, setFast] = useState(false)
  const [, setVersion] = useState(0)
  const [banner, setBanner] = useState<ShownBanner | null>(null)

  const arcadeRef = useRef<Arcade | null>(null)
  const watchRef = useRef<Watching | null>(null)
  const modeRef = useRef<GameMode>('arcade')
  const fastRef = useRef(false)
  const activeRef = useRef(active)
  const frameRef = useRef<FrameV2 | null>(null)
  const bannerSeq = useRef(0)
  const onRoundEndRef = useRef(options.onRoundEnd)
  onRoundEndRef.current = options.onRoundEnd

  useEffect(() => {
    activeRef.current = active
    if (!active) arcadeRef.current?.setTrigger(false)
  }, [active])

  const refresh = useCallback(() => setVersion((v) => v + 1), [])
  const showBanner = useCallback((b: Banner) => {
    bannerSeq.current += 1
    setBanner({ ...b, id: bannerSeq.current })
  }, [])

  // Physics (Rapier WASM) loads once; the arcade gets its own random seed.
  useEffect(() => {
    let cancelled = false
    initPhysics()
      .then(() => {
        if (cancelled) return
        arcadeRef.current = createArcade(CONFIG, randomSeed())
        frameRef.current = arcadeRef.current.snapshot()
        setReady(true)
      })
      .catch((e: unknown) => !cancelled && setError(e instanceof Error ? e.message : String(e)))
    return () => {
      cancelled = true
      arcadeRef.current?.free()
      arcadeRef.current = null
      watchRef.current?.runner.free()
      watchRef.current = null
    }
  }, [])

  // Banners fade after Godot's time.
  useEffect(() => {
    if (!banner) return
    const id = setTimeout(() => setBanner((b) => (b?.id === banner.id ? null : b)), banner.seconds * 1000)
    return () => clearTimeout(id)
  }, [banner])

  // The real-time loop.
  useEffect(() => {
    if (!ready) return
    let raf = 0
    let last = performance.now()
    let carry = 0
    let lastHud = 0
    let lastSig = ''
    /** What the panel shows at a glance: a change re-renders it at once. */
    const signature = () => {
      const w = watchRef.current
      if (modeRef.current === 'round' && w) return `r${w.runner.launched}|${w.landed}|${w.lost}|${w.scorer.state.storm}`
      const a = arcadeRef.current?.state
      return a ? `a${a.credits}|${a.bet}|${a.inPlay}|${a.jackpot}|${a.lanterns}|${a.storm}` : ''
    }

    const stepArcade = (arcade: Arcade) => {
      const e = arcade.step()
      for (const l of e.landings) {
        playMarble(l.pocket, l.win > 0)
        if (l.patterns.some((p) => p.pattern === 'jackpot')) playFanfare(true)
        else if (l.patterns.length > 0) playPattern()
      }
      for (const b of e.banners) {
        if (b.tone === 'storm') playStorm()
        showBanner(b)
      }
      return e.landings.length > 0 || e.banners.length > 0
    }

    const stepRound = (w: Watching) => {
      if (w.runner.done) {
        if (w.resultHash === null) {
          w.resultHash = w.runner.result().resultHash
          playFanfare(w.scorer.jackpots > 0)
          onRoundEndRef.current?.({ seedHex: w.seedHex, roundId: w.roundId, resultHash: w.resultHash, tag: w.tag })
          return true
        }
        return false
      }
      const wasStorm = w.scorer.state.storm
      const e = w.runner.step()
      w.lost += e.lost.length
      for (const { ballId, record } of e.landed) {
        w.landed++
        const { ball, patterns } = w.scorer.land(ballId, record)
        playMarble(ball.pocket, ball.totalBps > 0)
        if (patterns.length > 0) {
          w.patterns = [...patterns.slice().reverse(), ...w.patterns].slice(0, 6)
          if (patterns.some((p) => p.pattern === 'jackpot')) playFanfare(true)
          else playPattern()
        }
      }
      if (!wasStorm && w.scorer.state.storm) {
        playStorm()
        showBanner({ text: '⚡ THE STORM AWAKENS ⚡', tone: 'storm', seconds: 3 })
      }
      return e.landed.length > 0
    }

    const loop = (now: number) => {
      raf = requestAnimationFrame(loop)
      const elapsed = Math.min(250, now - last)
      last = now
      if (!activeRef.current) return
      const arcade = arcadeRef.current
      const watch = watchRef.current
      const speed = (modeRef.current === 'arcade' ? arcade?.state.testMode : fastRef.current) ? FAST : 1
      carry += elapsed * speed
      let ticks = Math.floor(carry / TICK_MS)
      carry -= ticks * TICK_MS
      if (ticks > MAX_TICKS_PER_FRAME) {
        ticks = MAX_TICKS_PER_FRAME
        carry = 0
      }
      let changed = false
      for (let i = 0; i < ticks; i++) {
        if (modeRef.current === 'round' && watch) changed = stepRound(watch) || changed
        else if (arcade) changed = stepArcade(arcade) || changed
      }
      frameRef.current = modeRef.current === 'round' && watch ? watch.runner.snapshot() : (arcade?.snapshot() ?? null)
      const sig = signature()
      if (changed || sig !== lastSig || now - lastHud > HUD_EVERY_MS) {
        lastHud = now
        lastSig = sig
        refresh()
      }
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [ready, refresh, showBanner])

  // Keyboard (Godot's controls).
  useEffect(() => {
    if (!ready) return
    const down = (e: KeyboardEvent) => {
      const arcade = arcadeRef.current
      if (!activeRef.current || !arcade || modeRef.current !== 'arcade' || isTyping(e.target) || e.ctrlKey || e.metaKey || e.altKey) return
      switch (e.key) {
        case ' ':
          arcade.setTrigger(true)
          break
        case 'ArrowUp':
          arcade.changeBet(+1)
          break
        case 'ArrowDown':
          arcade.changeBet(-1)
          break
        case 'r':
        case 'R':
          arcade.reset()
          break
        case 't':
        case 'T':
          arcade.toggleTest()
          break
        case 'h':
        case 'H':
          arcade.clearStats()
          break
        default:
          return
      }
      e.preventDefault()
      refresh()
    }
    const up = (e: KeyboardEvent) => {
      if (e.key === ' ') arcadeRef.current?.setTrigger(false)
    }
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    return () => {
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
    }
  }, [ready, refresh])

  const read = useCallback((): ViewInput => {
    const lanterns =
      modeRef.current === 'round' && watchRef.current
        ? watchRef.current.scorer.state.lanterns
        : (arcadeRef.current?.state.lanterns ?? 0)
    return { frame: frameRef.current, lanterns }
  }, [])

  const withArcade = (f: (a: Arcade) => void) => () => {
    if (arcadeRef.current) f(arcadeRef.current)
    refresh()
  }

  /** Frees the watched round; one left before it finished is reported as such. */
  const leaveRound = () => {
    const w = watchRef.current
    if (!w) return
    w.runner.free()
    watchRef.current = null
    if (w.resultHash === null) onRoundEndRef.current?.({ seedHex: w.seedHex, roundId: w.roundId, resultHash: null, tag: w.tag })
  }

  const startRound = (seedHex: string = randomSeedHex(), roundId = 1n, tag: number | null = null) => {
    leaveRound()
    watchRef.current = {
      runner: createRoundRunnerV2(parseSeed(seedHex), roundId, CONFIG),
      scorer: createScorer(payRulesFor(CONFIG)),
      seedHex,
      roundId,
      tag,
      landed: 0,
      lost: 0,
      patterns: [],
      resultHash: null,
    }
    arcadeRef.current?.setTrigger(false)
    modeRef.current = 'round'
    setMode('round')
    refresh()
  }

  const w = watchRef.current
  const round: RoundWatch | null =
    mode === 'round' && w
      ? {
          seedHex: w.seedHex,
          roundId: w.roundId,
          balls: CONFIG.timing.ballsPerRound,
          launched: w.runner.launched,
          landed: w.landed,
          lost: w.lost,
          storm: w.scorer.state.storm,
          lanterns: w.scorer.state.lanterns,
          storms: w.scorer.storms,
          winMultiple: w.scorer.totalBps / (CONFIG.timing.ballsPerRound * 10_000),
          patterns: w.patterns,
          done: w.resultHash !== null,
          resultHash: w.resultHash,
        }
      : null
  const arcadeState = arcadeRef.current?.state ?? null

  return {
    ready,
    error,
    mode,
    arcade: arcadeState,
    round,
    banner,
    speed: (mode === 'arcade' ? arcadeState?.testMode : fast) ? FAST : 1,
    read,
    actions: {
      trigger: (held) => arcadeRef.current?.setTrigger(held),
      bet: (delta) => withArcade((a) => a.changeBet(delta))(),
      reset: withArcade((a) => a.reset()),
      toggleTest: withArcade((a) => a.toggleTest()),
      clearStats: withArcade((a) => a.clearStats()),
      watchRound: () => startRound(),
      watchSeed: (seedHex, roundId, tag) => startRound(seedHex, roundId, tag ?? null),
      backToArcade: () => {
        leaveRound()
        modeRef.current = 'arcade'
        setMode('arcade')
      },
      toggleFast: () => {
        fastRef.current = !fastRef.current
        setFast(fastRef.current)
      },
    },
  }
}
