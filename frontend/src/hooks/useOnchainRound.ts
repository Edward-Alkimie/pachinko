/**
 * useOnchainRound: plays one round on Sui testnet from the player's wallet.
 *
 *   play() → wallet signs create_round (bet locked)          phase 'signing' → 'waitingSeed'
 *          → operator draws the seed                          phase 'waitingResult'
 *            onSeed(seed, round_id) plays it on the board     replay 'playing' → 'done' (with its hash)
 *            no result by the round's submit deadline → the player may refund()   phase 'refunded'
 *          → operator submits; challenge window runs           phase 'verifying'
 *            the page compares its replay hash with the submitted one (replayCheck);
 *            on a mismatch the player may challenge() with the bond (docs/CONTRACTS.md §1, step 1)
 *            once final, the check says what paid out (settledCheck: overturned / upheld / unchallenged / paid)
 *          → challenged: the committee is drawn and votes      phase 'challenged' (dispute shown)
 *            (once final, the votes are read back from events: findCommitteeVotes, so they stay shown)
 *          → finalized (after the window, by the committee, or by the admin fallback); payout
 *            from Finalized, verdict from Resolved if the round was challenged   phase 'final'
 *
 * Two clocks run here: `phase` follows the chain, `replay` follows the board. The panel shows
 * `stageOf(state)`, which holds every chain result back while the balls are still falling, so
 * the page never reveals the result before the animation does.
 *
 * The page only reads the chain (polls the Round) and signs the bet and any challenge; the
 * operator and arbiter (physics-service) do the rest. Failed reads are retried on the next poll.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { Transaction } from '@mysten/sui/transactions'
import { toHex } from '@mysten/sui/utils'
import {
  RoundCreated,
  RoundStatus,
  challengeTx,
  createRoundTx,
  eventType,
  fetchDispute,
  fetchRound,
  fetchSubmission,
  findCommitteeVotes,
  findFinalized,
  findPayoutCapped,
  findResolved,
  refundUnsubmittedTx,
  type Deployment,
} from '@pachinko/chain'
import { DEFAULT_CONFIG } from '@pachinko/physics'
import type { AppDAppKit } from '../onchain/dappKit'

/** Default bet per on-chain round: 0.01 SUI (the player can pick another: `play(betMist)`). */
export const BET_MIST = 10_000_000n
const POLL_MS = 1_500

/** Where the round is on-chain. */
export type OnchainPhase =
  | 'idle'
  | 'signing'
  | 'waitingSeed'
  | 'waitingResult'
  | 'verifying'
  | 'challenged'
  | 'final'
  | 'refunded'
  | 'error'

/** The page's own replay of the seed: `interrupted` = the board was given another round meanwhile. */
export type ReplayStatus = 'none' | 'playing' | 'done' | 'interrupted'

/** What the panel shows: the chain phase, except `playing` while the board is still animating. */
export type OnchainStage = OnchainPhase | 'playing'

/** How a challenge was settled (the round's `Resolved` event). */
export interface Resolution {
  readonly operatorHonest: boolean
  /** Who received the bond award. */
  readonly winner: string
  readonly awardMist: bigint
  /** Settled by the committee's votes, or by the admin fallback. */
  readonly byCommittee: boolean
}

/** The committee vote on a challenged round. */
export interface DisputeState {
  readonly deadlineMs: number
  /** Drawn verifiers (empty until drawn). */
  readonly committee: readonly string[]
  readonly votes: readonly { readonly voter: string; readonly resultHash: string }[]
}

/** A transaction the player signs during the round. */
export type WalletAction = 'challenge' | 'refund'

export interface OnchainState {
  readonly phase: OnchainPhase
  readonly roundObjectId: string | null
  readonly roundId: bigint | null
  readonly createDigest: string | null
  /** The round's seed (hex), once drawn. */
  readonly seedHex: string | null
  readonly replay: ReplayStatus
  /** Hash of the page's own replay, once it has played to the end. */
  readonly replayHash: string | null
  /** End of the challenge window (chain ms), once the result is submitted. */
  readonly deadlineMs: number | null
  /** Hash the operator submitted. */
  readonly submittedHash: string | null
  /** The operator's claimed pocket per ball (`-1` = never landed), once submitted. */
  readonly submittedOutcomes: readonly number[] | null
  /** Hash of the result the payout used (from `Finalized`), once final. */
  readonly paidHash: string | null
  /** When the bet becomes refundable if no result was submitted (`0` until seeded). */
  readonly submitDeadlineMs: number
  /** The committee vote: live while the round is challenged, then as it was settled. */
  readonly dispute: DisputeState | null
  /** The wallet is signing this action. */
  readonly walletAction: WalletAction | null
  readonly actionError: string | null
  readonly challengeDigest: string | null
  readonly refundDigest: string | null
  readonly payoutMist: bigint | null
  /** This round's bet (set when it is placed). */
  readonly betMist: bigint | null
  /** The house couldn't cover the win: the player got the whole treasury (`paid`) instead of `owed`. */
  readonly payoutCapped: { readonly owedMist: bigint; readonly paidMist: bigint } | null
  /** Set when the round was challenged and settled. */
  readonly resolution: Resolution | null
  readonly error: string | null
}

const INITIAL: OnchainState = {
  phase: 'idle',
  roundObjectId: null,
  roundId: null,
  createDigest: null,
  seedHex: null,
  replay: 'none',
  replayHash: null,
  deadlineMs: null,
  submittedHash: null,
  submittedOutcomes: null,
  paidHash: null,
  submitDeadlineMs: 0,
  dispute: null,
  walletAction: null,
  actionError: null,
  challengeDigest: null,
  refundDigest: null,
  payoutMist: null,
  betMist: null,
  payoutCapped: null,
  resolution: null,
  error: null,
}

/** Page phase for an on-chain round status. */
export function phaseFor(status: RoundStatus): OnchainPhase {
  switch (status) {
    case RoundStatus.BetLocked:
      return 'waitingSeed'
    case RoundStatus.Seeded:
      return 'waitingResult'
    case RoundStatus.Submitted:
      return 'verifying'
    case RoundStatus.Challenged:
      return 'challenged'
    case RoundStatus.Finalized:
      return 'final'
    case RoundStatus.Refunded:
      return 'refunded'
  }
}

/** What the panel shows: chain progress is held back while the board is still playing the round. */
export function stageOf(state: Pick<OnchainState, 'phase' | 'replay'>): OnchainStage {
  if (state.phase === 'error') return 'error'
  return state.replay === 'playing' ? 'playing' : state.phase
}

/**
 * Page replay vs submitted result, once both exist: `null` before that (or while the board plays),
 * `unavailable` if the replay was interrupted (replay the round again to check it).
 */
export type ReplayCheck = 'match' | 'mismatch' | 'unavailable' | null

export function replayCheck(
  state: Pick<OnchainState, 'replay' | 'replayHash' | 'submittedHash'>,
): ReplayCheck {
  if (state.submittedHash === null) return null
  if (state.replay === 'interrupted') return 'unavailable'
  if (state.replay !== 'done' || state.replayHash === null) return null
  return state.replayHash === state.submittedHash ? 'match' : 'mismatch'
}

/**
 * The replay check once the round is final, saying what the payout used:
 * - `overturned`: the replay disagreed, a challenge followed, and the committee overturned the result;
 * - `upheld`: the replay agreed, and the committee upheld the result after someone challenged it;
 * - `unchallenged`: the replay disagreed, but nobody challenged in time, so the submitted result paid out;
 * - `paid`: the replay agreed, nobody challenged, and the submitted result paid out.
 * Before the round is final, or when a verdict contradicts the replay, the plain check stays (with its ✗).
 */
export type SettledCheck = ReplayCheck | 'overturned' | 'upheld' | 'unchallenged' | 'paid'

export function settledCheck(check: ReplayCheck, final: boolean, resolution: Resolution | null): SettledCheck {
  if (!final) return check
  if (resolution === null) return check === 'mismatch' ? 'unchallenged' : check === 'match' ? 'paid' : check
  if (check === 'mismatch' && !resolution.operatorHonest) return 'overturned'
  if (check === 'match' && resolution.operatorHonest) return 'upheld'
  return check
}

/** The player may take the bet back: seeded, no result, and the submit deadline has passed. */
export function canRefund(
  state: Pick<OnchainState, 'phase' | 'submitDeadlineMs' | 'refundDigest'>,
  nowMs: number,
): boolean {
  const pastDeadline = state.submitDeadlineMs > 0 && nowMs >= state.submitDeadlineMs
  return state.phase === 'waitingResult' && pastDeadline && !state.refundDigest
}

/**
 * Each drawn verifier's vote, compared with the operator's submitted result: that is what the vote
 * decides (the contract compares the vote's hash with the submitted one).
 */
export type CommitteeVote = 'waiting' | 'matchesOperator' | 'differsFromOperator'

export function committeeVotes(
  dispute: DisputeState,
  submittedHash: string | null,
): { readonly verifier: string; readonly vote: CommitteeVote }[] {
  return dispute.committee.map((verifier) => {
    const vote = dispute.votes.find((v) => v.voter === verifier)
    if (!vote) return { verifier, vote: 'waiting' }
    return { verifier, vote: vote.resultHash === submittedHash ? 'matchesOperator' : 'differsFromOperator' }
  })
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

export function useOnchainRound(
  deployment: Deployment,
  dAppKit: AppDAppKit,
  /** Plays the seed on the board; resolves with the replay's hash once playback ends (null if cut short). */
  onSeed: (seedHex: string, roundId: bigint) => Promise<string | null>,
) {
  const [state, setState] = useState<OnchainState>(INITIAL)
  // Incremented by every play() and on unmount: an older follow loop sees a new number and stops.
  const runId = useRef(0)
  useEffect(() => () => void runId.current++, [])

  /** Plays the round's seed on the board and records how the replay ended. */
  const playSeed = useCallback(
    (seedHex: string, roundId: bigint, myRun: number) => {
      setState((s) => ({ ...s, seedHex, replay: 'playing', replayHash: null }))
      void onSeed(seedHex, roundId).then((replayHash) => {
        if (myRun !== runId.current) return
        setState((s) => ({ ...s, replay: replayHash ? 'done' : 'interrupted', replayHash }))
      })
    },
    [onSeed],
  )

  /** Reads the round once and moves the page forward. Returns true when the round is settled. */
  const poll = useCallback(
    async (objectId: string, myRun: number, seedPlayed: boolean): Promise<{ settled: boolean; seedPlayed: boolean }> => {
      const client = dAppKit.getClient()
      const round = await fetchRound(client, objectId)
      if (myRun !== runId.current) return { settled: true, seedPlayed }

      if (round.seed && !seedPlayed) {
        if (round.configVersion !== DEFAULT_CONFIG.version) {
          throw new FatalError(`round uses physics ${round.configVersion}, this page runs ${DEFAULT_CONFIG.version}`)
        }
        playSeed(toHex(round.seed), round.roundId, myRun)
        seedPlayed = true
      }

      const phase = phaseFor(round.status)
      const submitDeadlineMs = round.submitDeadlineMs
      if (phase === 'challenged') {
        // The votes are compared with the operator's result: read it too, in case a poll missed the window.
        const [d, submission] = await Promise.all([
          fetchDispute(client, deployment, objectId),
          fetchSubmission(client, deployment, objectId),
        ])
        const votes = d.votes.map((v) => ({ voter: v.voter, resultHash: toHex(v.resultHash) }))
        setState((s) => ({
          ...s,
          phase,
          dispute: { deadlineMs: d.deadlineMs, committee: d.committee, votes },
          submittedHash: toHex(submission.resultHash),
          submittedOutcomes: submission.outcomes,
          deadlineMs: submission.deadlineMs,
        }))
        return { settled: false, seedPlayed }
      }
      if (phase === 'verifying') {
        const submission = await fetchSubmission(client, deployment, objectId)
        const submittedHash = toHex(submission.resultHash)
        setState((s) => ({
          ...s,
          phase,
          deadlineMs: submission.deadlineMs,
          submittedHash,
          submittedOutcomes: submission.outcomes,
        }))
        return { settled: false, seedPlayed }
      }
      if (phase === 'final') {
        // A challenge can be settled between two polls, so always look for a verdict.
        const [finalized, resolved, capped] = await Promise.all([
          findFinalized(client, deployment.packageId, objectId),
          findResolved(client, deployment.packageId, objectId),
          findPayoutCapped(client, deployment.packageId, objectId),
        ])
        // The status can be read a moment before the event is indexed: try again next poll.
        if (!finalized) return { settled: false, seedPlayed }
        const resolution = resolved
          ? {
              operatorHonest: resolved.operator_honest,
              winner: resolved.winner,
              awardMist: BigInt(resolved.award),
              byCommittee: resolved.by_committee,
            }
          : null
        // The Dispute object is gone once settled: read the final votes from events,
        // so the committee stays on screen with every vote that decided the round.
        const settledDispute = resolved ? await findCommitteeVotes(client, deployment.packageId, objectId) : null
        const dispute = settledDispute && {
          deadlineMs: settledDispute.deadlineMs,
          committee: settledDispute.committee,
          votes: settledDispute.votes.map((v) => ({ voter: v.voter, resultHash: toHex(v.resultHash) })),
        }
        setState((s) => ({
          ...s,
          phase,
          payoutMist: BigInt(finalized.payout),
          payoutCapped: capped ? { owedMist: BigInt(capped.owed), paidMist: BigInt(capped.paid) } : null,
          paidHash: toHex(Uint8Array.from(finalized.result_hash)),
          resolution,
          dispute: dispute ?? s.dispute,
        }))
        return { settled: true, seedPlayed }
      }
      setState((s) => ({ ...s, phase, submitDeadlineMs }))
      return { settled: phase === 'refunded', seedPlayed }
    },
    [dAppKit, deployment, playSeed],
  )

  /** Polls the round until it is settled. A failed read (e.g. a network blip) is retried. */
  const follow = useCallback(
    async (objectId: string, myRun: number) => {
      let seedPlayed = false
      for (;;) {
        try {
          const step = await poll(objectId, myRun, seedPlayed)
          if (step.settled) return
          seedPlayed = step.seedPlayed
        } catch (err) {
          if (err instanceof FatalError) throw err
          console.warn('useOnchainRound: read failed, retrying', err)
        }
        if (myRun !== runId.current) return
        await sleep(POLL_MS)
      }
    },
    [poll],
  )

  const play = useCallback(async (betMist: bigint = BET_MIST) => {
    const myRun = ++runId.current
    setState({ ...INITIAL, phase: 'signing', betMist })
    try {
      const result = await dAppKit.signAndExecuteTransaction({ transaction: createRoundTx(deployment, betMist) })
      const tx = result.Transaction ?? result.FailedTransaction
      if (!tx.status.success) throw new Error(`bet failed: ${JSON.stringify(tx.status.error)}`)

      // The wallet result has no events; read them once the transaction is indexed.
      const indexed = await dAppKit.getClient().core.waitForTransaction({ digest: tx.digest, include: { events: true } })
      const event = indexed.Transaction?.events.find(
        (e) => e.eventType === eventType(deployment.packageId, 'RoundCreated'),
      )
      if (!event) throw new Error(`no RoundCreated event in ${tx.digest}`)
      const created = RoundCreated.parse(event.bcs)
      if (myRun !== runId.current) return

      setState((s) => ({
        ...s,
        phase: 'waitingSeed',
        roundObjectId: created.round,
        roundId: BigInt(created.round_id),
        createDigest: tx.digest,
      }))
      await follow(created.round, myRun)
    } catch (err) {
      if (myRun !== runId.current) return
      console.error('useOnchainRound:', err)
      setState((s) => ({ ...s, phase: 'error', error: err instanceof Error ? err.message : String(err) }))
    }
  }, [dAppKit, deployment, follow])

  /** Plays this round's seed again, e.g. after the board was given another seed mid-round. */
  const replayAgain = useCallback(() => {
    if (state.seedHex === null || state.roundId === null) return
    playSeed(state.seedHex, state.roundId, runId.current)
  }, [playSeed, state.seedHex, state.roundId])

  /** Signs a player action for this round; the follow loop then sees its effect on-chain. */
  const sign = useCallback(
    async (action: WalletAction, transaction: Transaction) => {
      setState((s) => ({ ...s, walletAction: action, actionError: null }))
      try {
        const result = await dAppKit.signAndExecuteTransaction({ transaction })
        const tx = result.Transaction ?? result.FailedTransaction
        if (!tx.status.success) throw new Error(`${action} failed: ${JSON.stringify(tx.status.error)}`)
        const digest = action === 'challenge' ? { challengeDigest: tx.digest } : { refundDigest: tx.digest }
        setState((s) => ({ ...s, walletAction: null, ...digest }))
      } catch (err) {
        console.error(`useOnchainRound: ${action}`, err)
        setState((s) => ({ ...s, walletAction: null, actionError: err instanceof Error ? err.message : String(err) }))
      }
    },
    [dAppKit],
  )

  /** Disputes the submitted result with the challenger bond (the player decides; only inside the window). */
  const challenge = useCallback(async () => {
    if (state.roundObjectId) await sign('challenge', challengeTx(deployment, state.roundObjectId))
  }, [deployment, sign, state.roundObjectId])

  /** Takes the bet back when the operator missed the round's submit deadline. */
  const refund = useCallback(async () => {
    if (state.roundObjectId) await sign('refund', refundUnsubmittedTx(deployment, state.roundObjectId))
  }, [deployment, sign, state.roundObjectId])

  return { state, play, challenge, refund, replayAgain }
}

/** An error that retrying won't fix (e.g. the round needs another physics version). */
class FatalError extends Error {}
