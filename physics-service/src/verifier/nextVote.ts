/**
 * What one verifier should do next for a challenged round, decided from on-chain state only
 * (the round and its dispute), so the node can restart at any point. docs/CONTRACTS.md §11.
 *
 *   no committee yet → the operator draws it; if it hasn't within DRAW_GRACE_MS, draw it (a cheating
 *   operator would rather have none) · drawn and not voted → re-run and vote · then the operator settles;
 *   if it still hasn't by the vote deadline, settle for it (the reward and the stake depend on it)
 */
import { RoundStatus, decidedHash, type DisputeView, type RoundView } from '@pachinko/chain'
import { CLOCK_MARGIN_MS } from '../operator/nextAction'

/** How long after a challenge the operator has to draw the committee before a verifier does. */
export const DRAW_GRACE_MS = 10_000

export type VerifierAction =
  | { readonly kind: 'select' }
  | { readonly kind: 'vote' }
  /** The committee decided and the operator's turn is over: settle the round. */
  | { readonly kind: 'settle' }
  | { readonly kind: 'wait'; readonly untilMs: number }
  /** Nothing left for this verifier in this round. */
  | { readonly kind: 'done'; readonly reason: string }

/**
 * @param dispute the round's dispute (only needed while CHALLENGED)
 * @param me this verifier's address
 * @param voteWindowMs the House's vote window (the challenge came this long before the dispute's deadline)
 */
export function verifierAction(
  round: RoundView,
  dispute: DisputeView | null,
  me: string,
  nowMs: number,
  configVersion: string,
  voteWindowMs: number,
): VerifierAction {
  if (round.status !== RoundStatus.Challenged) return { kind: 'done', reason: 'settled' }
  if (round.configVersion !== configVersion) {
    return { kind: 'done', reason: `needs physics ${round.configVersion}, this verifier runs ${configVersion}` }
  }
  if (dispute === null) throw new Error('a challenged round needs its dispute')
  const closed = nowMs >= dispute.deadlineMs
  if (dispute.committee.length === 0) {
    if (closed) return { kind: 'done', reason: 'vote closed' }
    const operatorsTurn = nowMs < dispute.deadlineMs - voteWindowMs + DRAW_GRACE_MS
    // Look again on the next tick: voting starts as soon as the operator has drawn.
    return operatorsTurn ? { kind: 'wait', untilMs: nowMs } : { kind: 'select' }
  }
  if (!dispute.committee.includes(me)) return { kind: 'done', reason: 'not drawn' }
  const decided = decidedHash(dispute.votes) !== null
  const anyoneSettlesAt = dispute.deadlineMs + CLOCK_MARGIN_MS
  if (nowMs >= anyoneSettlesAt) return decided ? { kind: 'settle' } : { kind: 'done', reason: 'vote closed' }
  if (decided || closed || dispute.votes.some((v) => v.voter === me)) return { kind: 'wait', untilMs: anyoneSettlesAt }
  return { kind: 'vote' }
}
