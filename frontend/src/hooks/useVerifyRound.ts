/**
 * useVerifyRound: reads any round of the deployment from the chain and checks it.
 *
 *   verify(n)      → findRoundByNumber (RoundCreated) → fetchRound (status, seed) + fetchRoundHistory (events)
 *                  → check: the page's checker (a Web Worker) re-runs the seed with the engine of the
 *                    round's physics version (`replayRound`): verdict in seconds, plus the balls where the
 *                    submitted ball records differ (`diffRecords`: pocket, bonus, flags, landing tick)
 *   watchOnBoard() → optional: plays the same round on the board (v1) or on Lantern Falls (v2) to watch;
 *                    resolves with that playback's hash once the balls land (null if cut short)
 *
 * The check and the watch run the same physics code, so the watch's hash equals the check's; the
 * page flags it if it ever doesn't (a broken browser).
 */
import { useCallback, useRef, useState } from 'react'
import type { ClientWithCoreApi } from '@mysten/sui/client'
import { toHex } from '@mysten/sui/utils'
import {
  fetchRound,
  fetchRoundHistory,
  findRoundByNumber,
  fromOnchainBalls,
  type Deployment,
  type RoundHistory,
  type RoundView,
} from '@pachinko/chain'
import { diffRecords, engineFor, type RecordDiff, type Replay } from '@pachinko/physics'
import { defaultChecker, type Checker } from '../replay/checker'

export interface VerifiedRound {
  readonly round: RoundView
  /** The bet as placed (the Round itself holds 0 once it is settled). */
  readonly betMist: bigint
  readonly seedHex: string | null
  /** This page can check the round: the seed is drawn and this build has its physics version. */
  readonly canReplay: boolean
  readonly history: RoundHistory
}

/** The page's own re-run of the round. */
export type Check =
  | { readonly status: 'none' }
  | { readonly status: 'checking' }
  /** `diff`: balls where the submitted result differs from the replay (null = nothing submitted); `ms`: time taken. */
  | { readonly status: 'done'; readonly replay: Replay; readonly diff: readonly RecordDiff[] | null; readonly ms: number }
  | { readonly status: 'error'; readonly error: string }

/** Watching the round play: `interrupted` = the board was given another round first. */
export type BoardWatch =
  | { readonly status: 'none' | 'playing' | 'interrupted' }
  | { readonly status: 'done'; readonly hash: string }

export type VerifyState =
  | { readonly status: 'idle' }
  | { readonly status: 'loading'; readonly roundId: bigint }
  | {
      readonly status: 'done'
      readonly roundId: bigint
      readonly result: VerifiedRound
      readonly check: Check
      readonly watch: BoardWatch
    }
  | { readonly status: 'error'; readonly roundId: bigint; readonly error: string }

/** Plays a round to watch; resolves with its hash once the balls land (null if cut short). */
export type WatchOnBoard = (seedHex: string, roundId: bigint, version: string) => Promise<string | null>

const messageOf = (err: unknown) => (err instanceof Error ? err.message : String(err))

export function useVerifyRound(
  deployment: Deployment,
  client: ClientWithCoreApi,
  watchRound: WatchOnBoard,
  checker: Checker = defaultChecker,
) {
  const [state, setState] = useState<VerifyState>({ status: 'idle' })
  // A newer verify() makes an older, slower one (and its check) drop its result.
  const runId = useRef(0)
  // A newer watchOnBoard() makes an older one (cut short by it) drop its outcome.
  const watchId = useRef(0)
  // The board is playing a round this hook started (so verifying another round may take it over).
  const [ownWatchPlaying, setOwnWatchPlaying] = useState(false)

  const verify = useCallback(
    async (roundId: bigint) => {
      const myRun = ++runId.current
      setState({ status: 'loading', roundId })
      let result: VerifiedRound
      try {
        const created = await findRoundByNumber(client, deployment.packageId, roundId)
        if (!created) throw new Error(`No round #${roundId} on this deployment.`)
        const [round, history] = await Promise.all([
          fetchRound(client, created.round),
          fetchRoundHistory(client, deployment.packageId, created.round),
        ])
        const seedHex = round.seed ? toHex(round.seed) : null
        const canReplay = seedHex !== null && engineFor(round.configVersion) !== null
        result = { round, betMist: BigInt(created.bet), seedHex, canReplay, history }
      } catch (err) {
        if (myRun === runId.current) setState({ status: 'error', roundId, error: messageOf(err) })
        return
      }
      if (myRun !== runId.current) return
      const none = { status: 'none' } as const
      setState({ status: 'done', roundId, result, check: result.canReplay ? { status: 'checking' } : none, watch: none })
      if (!result.canReplay || result.seedHex === null) return

      let check: Check
      const started = performance.now()
      try {
        const replay = await checker.replay(result.seedHex, result.round.roundId, result.round.configVersion)
        const submitted = result.history.submitted
        const diff = submitted ? diffRecords(replay.balls, fromOnchainBalls(submitted.balls)) : null
        check = { status: 'done', replay, diff, ms: Math.round(performance.now() - started) }
      } catch (err) {
        check = { status: 'error', error: messageOf(err) }
      }
      if (myRun === runId.current) setState((s) => (s.status === 'done' ? { ...s, check } : s))
    },
    [client, deployment, checker],
  )

  /** Plays the shown round to watch it (the check does not need this). */
  const watchOnBoard = useCallback(async () => {
    if (state.status !== 'done' || !state.result.canReplay || state.result.seedHex === null) return
    const myRun = runId.current
    const myWatch = ++watchId.current
    setState((s) => (s.status === 'done' ? { ...s, watch: { status: 'playing' } } : s))
    setOwnWatchPlaying(true)
    const { seedHex, round } = state.result
    const hash = await watchRound(seedHex, round.roundId, round.configVersion)
    if (myWatch !== watchId.current) return
    setOwnWatchPlaying(false)
    if (myRun !== runId.current) return
    const watch: BoardWatch = hash === null ? { status: 'interrupted' } : { status: 'done', hash }
    setState((s) => (s.status === 'done' ? { ...s, watch } : s))
  }, [state, watchRound])

  return { state, verify, watchOnBoard, ownWatchPlaying }
}
