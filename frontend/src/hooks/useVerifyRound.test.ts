// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react'
import type { ClientWithCoreApi } from '@mysten/sui/client'
import { describe, expect, it, vi } from 'vitest'
import * as chain from '@pachinko/chain'
import { RoundStatus, toOnchainBalls, type Deployment, type RoundHistory, type RoundView } from '@pachinko/chain'
import { DEFAULT_CONFIG, LANTERN_FALLS_CONFIG, type Replay } from '@pachinko/physics'
import type { Checker } from '../replay/checker'
import { useVerifyRound } from './useVerifyRound'

vi.mock('@pachinko/chain', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@pachinko/chain')>()),
  findRoundByNumber: vi.fn(),
  fetchRound: vi.fn(),
  fetchRoundHistory: vi.fn(),
}))

const SEED = Uint8Array.from({ length: 32 }, (_, i) => i)
const SEED_HEX = '000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f'
const HASH = 'aa'.repeat(32)
const DEPLOYMENT = { packageId: `0x${'01'.repeat(32)}` } as Deployment
const CLIENT = {} as ClientWithCoreApi
const HISTORY = { votes: [], submitted: null } as unknown as RoundHistory

function round(seed: Uint8Array | null, configVersion = DEFAULT_CONFIG.version): RoundView {
  return {
    objectId: '0xab',
    roundId: 1n,
    player: '0x2',
    configVersion,
    seed,
    betMist: 0n,
    status: RoundStatus.Finalized,
    submitDeadlineMs: 0,
    takeDeadlineMs: 0,
  }
}

/** A replay whose balls land in `pockets`. */
function replayOf(pockets: number[], version = DEFAULT_CONFIG.version): Replay {
  return {
    version,
    engine: version === DEFAULT_CONFIG.version ? 'v1' : 'v2',
    endTick: 10,
    resultHash: HASH,
    balls: pockets.map((pocket, ballId) => ({ ballId, pocket, landedTick: pocket < 0 ? -1 : 5, bonus: 0, flags: 0 })),
    score: null,
  }
}

function fakeChecker(replay: Replay | Error) {
  const checker = {
    replay: vi.fn<Checker['replay']>(async () => {
      if (replay instanceof Error) throw replay
      return replay
    }),
    selfTest: vi.fn<Checker['selfTest']>(),
  }
  return checker
}

function setUp(view: RoundView | null, history: RoundHistory = HISTORY) {
  vi.mocked(chain.findRoundByNumber).mockResolvedValue(
    view ? ({ round: '0xab', bet: '10000000' } as Awaited<ReturnType<typeof chain.findRoundByNumber>>) : null,
  )
  if (view) vi.mocked(chain.fetchRound).mockResolvedValue(view)
  vi.mocked(chain.fetchRoundHistory).mockResolvedValue(history)
}

describe('useVerifyRound', () => {
  it('checks the round by itself, without the board, with the engine of its version', async () => {
    setUp(round(SEED))
    const checker = fakeChecker(replayOf([0, 1]))
    const watch = vi.fn(async () => HASH)
    const { result } = renderHook(() => useVerifyRound(DEPLOYMENT, CLIENT, watch, checker))
    await act(() => result.current.verify(1n))
    await waitFor(() => expect(result.current.state).toMatchObject({ check: { status: 'done' } }))
    expect(checker.replay).toHaveBeenCalledWith(SEED_HEX, 1n, DEFAULT_CONFIG.version)
    expect(result.current.state).toMatchObject({
      status: 'done',
      roundId: 1n,
      watch: { status: 'none' },
      result: { betMist: 10_000_000n, canReplay: true, history: HISTORY },
      check: { status: 'done', replay: { resultHash: HASH }, diff: null },
    })
    expect(watch).not.toHaveBeenCalled()
  })

  it('lists the balls where the submitted records differ from the check', async () => {
    const lost = { pocket: -1, bonus: 0, flags: 0, landedTick: 0xffffffff }
    const claimed = [{ pocket: 0, bonus: 0, flags: 0, landedTick: 5 }, { pocket: 4, bonus: 0, flags: 0, landedTick: 5 }, lost]
    const submitted = { balls: Array.from(toOnchainBalls(claimed)), result_hash: [] }
    setUp(round(SEED), { ...HISTORY, submitted } as unknown as RoundHistory)
    const { result } = renderHook(() => useVerifyRound(DEPLOYMENT, CLIENT, vi.fn(), fakeChecker(replayOf([0, 1, 2]))))
    await act(() => result.current.verify(1n))
    await waitFor(() => expect(result.current.state).toMatchObject({ check: { status: 'done' } }))
    expect(result.current.state).toMatchObject({
      check: {
        diff: [
          { ballId: 1, replay: { pocket: 1 }, claimed: { pocket: 4 } },
          { ballId: 2, replay: { pocket: 2 }, claimed: lost },
        ],
      },
    })
  })

  it('checks a Lantern Falls (v2) round too, and watches it with its version', async () => {
    const v2 = LANTERN_FALLS_CONFIG.version
    setUp(round(SEED, v2))
    const checker = fakeChecker(replayOf([3], v2))
    const watch = vi.fn(async () => HASH)
    const { result } = renderHook(() => useVerifyRound(DEPLOYMENT, CLIENT, watch, checker))
    await act(() => result.current.verify(1n))
    await waitFor(() => expect(result.current.state).toMatchObject({ check: { status: 'done' } }))
    expect(checker.replay).toHaveBeenCalledWith(SEED_HEX, 1n, v2)

    await act(() => result.current.watchOnBoard())
    expect(watch).toHaveBeenCalledWith(SEED_HEX, 1n, v2)
    expect(result.current.state).toMatchObject({ watch: { status: 'done', hash: HASH } })
    expect(result.current.ownWatchPlaying).toBe(false)
  })

  it('marks a watch cut short as interrupted; the check stands', async () => {
    setUp(round(SEED))
    const { result } = renderHook(() => useVerifyRound(DEPLOYMENT, CLIENT, async () => null, fakeChecker(replayOf([0]))))
    await act(() => result.current.verify(1n))
    await waitFor(() => expect(result.current.state).toMatchObject({ check: { status: 'done' } }))
    await act(() => result.current.watchOnBoard())
    expect(result.current.state).toMatchObject({ watch: { status: 'interrupted' }, check: { status: 'done' } })
  })

  it('reports a check that fails', async () => {
    setUp(round(SEED))
    const { result } = renderHook(() => useVerifyRound(DEPLOYMENT, CLIENT, vi.fn(), fakeChecker(new Error('wasm failed'))))
    await act(() => result.current.verify(1n))
    await waitFor(() => expect(result.current.state).toMatchObject({ check: { status: 'error', error: 'wasm failed' } }))
  })

  it('does not check or watch a round of a physics version this page does not have', async () => {
    setUp(round(SEED, 'pachinko-v9'))
    const checker = fakeChecker(replayOf([0]))
    const watch = vi.fn(async () => HASH)
    const { result } = renderHook(() => useVerifyRound(DEPLOYMENT, CLIENT, watch, checker))
    await act(() => result.current.verify(1n))
    await act(() => result.current.watchOnBoard())
    expect(checker.replay).not.toHaveBeenCalled()
    expect(watch).not.toHaveBeenCalled()
    expect(result.current.state).toMatchObject({ result: { canReplay: false }, check: { status: 'none' } })
  })

  it('has nothing to check before the seed is drawn', async () => {
    setUp(round(null))
    const checker = fakeChecker(replayOf([0]))
    const { result } = renderHook(() => useVerifyRound(DEPLOYMENT, CLIENT, vi.fn(), checker))
    await act(() => result.current.verify(1n))
    expect(checker.replay).not.toHaveBeenCalled()
    expect(result.current.state).toMatchObject({ result: { seedHex: null, canReplay: false }, check: { status: 'none' } })
  })

  it('reports a round number that does not exist', async () => {
    setUp(null)
    const { result } = renderHook(() => useVerifyRound(DEPLOYMENT, CLIENT, vi.fn(), fakeChecker(replayOf([0]))))
    await act(() => result.current.verify(99n))
    expect(result.current.state).toEqual({ status: 'error', roundId: 99n, error: 'No round #99 on this deployment.' })
  })
})
