// @vitest-environment jsdom
/**
 * Tests the real hook end to end (real physics, real React state), with the
 * animation clock faked so a 12-second round plays back instantly.
 */
import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_CONFIG } from '@pachinko/physics'
import type { RoundResult } from '@pachinko/physics'
import { useRound } from './useRound'

const GOLDEN_SEED = '000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f'
const GOLDEN_HASH = '06e86fe4ce78394b27ef1d942c164292ce763d94aa54ca20f82ccdb24b818151'
/** Each fake animation frame jumps 1 s ahead (= 120 ticks). */
const FAKE_FRAME_MS = 1000

beforeEach(() => {
  let now = 0
  vi.spyOn(performance, 'now').mockImplementation(() => now)
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) =>
    setTimeout(() => cb((now += FAKE_FRAME_MS)), 0) as unknown as number,
  )
  vi.stubGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id))
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('useRound', () => {
  it('starts idle', () => {
    const { result } = renderHook(() => useRound(DEFAULT_CONFIG))
    expect(result.current.state.status).toBe('idle')
  })

  it('simulates, plays back to the end, and reports the golden hash', async () => {
    const { result } = renderHook(() => useRound(DEFAULT_CONFIG))
    const seen = new Set<string>()

    act(() => void result.current.start(GOLDEN_SEED, 1n))
    seen.add(result.current.state.status)

    await waitFor(
      () => {
        seen.add(result.current.state.status)
        expect(result.current.state.status).toBe('done')
      },
      { timeout: 30_000, interval: 5 },
    )

    const { state } = result.current
    expect(seen.has('simulating')).toBe(true)
    expect(state.result?.resultHash).toBe(GOLDEN_HASH)
    expect(state.tick).toBe(state.result?.endTick)
    expect(state.seedHex).toBe(GOLDEN_SEED)
    expect(state.roundId).toBe(1n)
  }, 60_000)

  it('resolves start() only once playback has ended', async () => {
    const { result } = renderHook(() => useRound(DEFAULT_CONFIG))
    let resolved: RoundResult | null = null
    await act(async () => {
      resolved = await result.current.start(GOLDEN_SEED, 1n)
    })
    expect(resolved).not.toBeNull()
    expect(resolved!.resultHash).toBe(GOLDEN_HASH)
    expect(result.current.state.status).toBe('done')
  }, 60_000)

  it('resolves a replaced round with null', async () => {
    const { result, unmount } = renderHook(() => useRound(DEFAULT_CONFIG))
    let first: unknown = 'pending'
    act(() => {
      void result.current.start(GOLDEN_SEED, 1n).then((r) => (first = r))
    })
    await waitFor(() => expect(result.current.state.status).toBe('playing'), { timeout: 30_000, interval: 5 })

    act(() => void result.current.start(GOLDEN_SEED, 2n))
    await waitFor(() => expect(first).toBeNull())
    unmount()
  }, 60_000)

  describe('replay controls', () => {
    /** Starts the golden round and pauses it as soon as it plays, so ticks only move when a test says so. */
    async function pausedRound() {
      const hook = renderHook(() => useRound(DEFAULT_CONFIG))
      let resolved: RoundResult | null | 'pending' = 'pending'
      act(() => {
        void hook.result.current.start(GOLDEN_SEED, 1n).then((r) => (resolved = r))
      })
      await waitFor(() => expect(hook.result.current.state.status).toBe('playing'), { timeout: 30_000, interval: 5 })
      act(() => hook.result.current.controls.pause())
      return { ...hook, resolved: () => resolved }
    }

    it('pauses: the tick stands still until resumed', async () => {
      const { result, unmount } = await pausedRound()
      const tick = result.current.state.tick
      expect(result.current.state.paused).toBe(true)
      await new Promise((r) => setTimeout(r, 50))
      expect(result.current.state.tick).toBe(tick)
      act(() => result.current.controls.resume())
      await waitFor(() => expect(result.current.state.tick).toBeGreaterThan(tick))
      unmount()
    }, 60_000)

    it('seeks straight to any tick, and plays on from there at the chosen speed', async () => {
      const { result, unmount } = await pausedRound()
      act(() => result.current.controls.seek(600))
      expect(result.current.state.tick).toBe(600)
      act(() => result.current.controls.setSpeed(4))
      expect(result.current.state.speed).toBe(4)
      act(() => result.current.controls.resume())
      // One fake frame = 1 s = 120 ticks, ×4 = 480 ticks per frame (frames may run ahead of the check).
      await waitFor(() => expect(result.current.state.tick).toBeGreaterThan(600))
      const { tick, result: round } = result.current.state
      if (tick < round!.endTick) expect((tick - 600) % 480).toBe(0)
      unmount()
    }, 60_000)

    it('seeking to the end finishes the round with the same result hash', async () => {
      const { result, resolved, unmount } = await pausedRound()
      const end = result.current.state.result!.endTick
      act(() => result.current.controls.seek(end + 500))
      expect(result.current.state.tick).toBe(end)
      expect(result.current.state.status).toBe('done')
      await waitFor(() => expect(resolved()).not.toBe('pending'))
      expect((resolved() as RoundResult).resultHash).toBe(GOLDEN_HASH)
      unmount()
    }, 60_000)

    it('restarts from tick 0 and plays again, also after the end', async () => {
      const { result, unmount } = await pausedRound()
      act(() => result.current.controls.seek(result.current.state.result!.endTick))
      expect(result.current.state.status).toBe('done')
      act(() => result.current.controls.restart())
      expect(result.current.state.tick).toBe(0)
      expect(result.current.state.status).toBe('playing')
      expect(result.current.state.paused).toBe(false)
      await waitFor(() => expect(result.current.state.tick).toBeGreaterThan(0))
      unmount()
    }, 60_000)
  })

  it('shows an error instead of crashing on a bad seed', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { result } = renderHook(() => useRound(DEFAULT_CONFIG))
    act(() => void result.current.start('not-a-seed', 1n))
    await waitFor(() => expect(result.current.state.status).toBe('error'))
    expect(result.current.state.error).toMatch(/Simulation failed: seed must be/)
  })
})
