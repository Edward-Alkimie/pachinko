/**
 * The Verify page's rules, kept pure: what a round's on-chain history plus this browser's own
 * replay say about it, and the page route (`#verify/<round>`, so a round can be shared as a link).
 */
import { RoundStatus, type RoundHistory } from '@pachinko/chain'
import { toHex } from '@mysten/sui/utils'

/**
 * verified       paid from the result your replay gives, never challenged
 * caught         a forged result was challenged and overturned; paid from your replay's result
 * upheld         a challenge failed: the operator was honest; paid from your replay's result
 * unchallenged   the operator's result is NOT what your replay gives, nobody challenged it in time, and it paid out
 * paidMismatch   the result the player was paid from is NOT what your replay gives, even after a challenge
 * refunded       no result arrived in time; the bet went back
 * inProgress     not settled yet
 */
export type Verdict = 'verified' | 'caught' | 'upheld' | 'unchallenged' | 'paidMismatch' | 'refunded' | 'inProgress'

/** The hash the player was paid from (the corrected one after a successful challenge), or null. */
export function paidHash(history: RoundHistory): string | null {
  return history.finalized ? toHex(Uint8Array.from(history.finalized.result_hash)) : null
}

/** What the page concludes. `replayHash` is this browser's replay of the round's seed. */
export function verdictOf(status: RoundStatus, history: RoundHistory, replayHash: string): Verdict {
  if (status === RoundStatus.Refunded) return 'refunded'
  const paid = paidHash(history)
  if (status !== RoundStatus.Finalized || paid === null) return 'inProgress'
  if (paid !== replayHash) return history.challenged ? 'paidMismatch' : 'unchallenged'
  if (!history.resolved) return 'verified'
  return history.resolved.operator_honest ? 'upheld' : 'caught'
}

/** One check: passed, failed, still waiting, or not applicable to this round. */
export type CheckState = 'ok' | 'bad' | 'wait' | 'na'
export type CheckId = 'seed' | 'replay' | 'operator' | 'paid'

export interface ChecklistInput {
  /** A round read from the chain (false: a seed pasted by hand, with no chain record). */
  readonly onchain: boolean
  readonly seedDrawn: boolean
  /** This page runs the round's physics version. */
  readonly canReplay: boolean
  /** This browser's replay hash, once the balls have landed. */
  readonly replayHash: string | null
  readonly submittedHash: string | null
  readonly paidHash: string | null
  readonly refunded: boolean
}

/**
 * The Verify page's four checks, in order:
 *   seed      the seed came from Sui randomness (it is on the round's chain record)
 *   replay    this browser replayed the round and every ball landed
 *   operator  the operator's submitted result is the replay's
 *   paid      the payout was made on the replay's result
 * A pasted seed has no chain record, so it proves only the replay.
 */
export function verifyChecklist(input: ChecklistInput): readonly { readonly id: CheckId; readonly state: CheckState }[] {
  const { onchain, seedDrawn, canReplay, replayHash, submittedHash, paidHash: paid, refunded } = input
  const compare = (hash: string | null): CheckState => {
    if (!onchain || refunded) return 'na'
    if (hash === null || replayHash === null) return 'wait'
    return hash === replayHash ? 'ok' : 'bad'
  }
  const replay: CheckState = replayHash ? 'ok' : !canReplay && (seedDrawn || !onchain) ? 'na' : 'wait'
  return [
    { id: 'seed', state: !onchain ? 'na' : seedDrawn ? 'ok' : 'wait' },
    { id: 'replay', state: replay },
    { id: 'operator', state: compare(submittedHash) },
    { id: 'paid', state: compare(paid) },
  ]
}

/** The seal: 印 when all four checks pass, 否 when any fails, faint otherwise. */
export function sealOf(checks: readonly { readonly state: CheckState }[]): 'on' | 'bad' | 'off' {
  if (checks.some((c) => c.state === 'bad')) return 'bad'
  return checks.every((c) => c.state === 'ok') ? 'on' : 'off'
}

export type Route =
  | { readonly view: 'play' }
  | { readonly view: 'verify'; readonly round: bigint | null }
  | { readonly view: 'activity' }

/** `#verify/12` → verify round 12 · `#verify` → the empty Verify view · `#activity` → Activity · anything else → play. */
export function parseRoute(hash: string): Route {
  if (hash === '#activity') return { view: 'activity' }
  const match = /^#verify(?:\/(\d+))?$/.exec(hash)
  if (!match) return { view: 'play' }
  return { view: 'verify', round: match[1] ? BigInt(match[1]) : null }
}

export function routeHash(route: Route): string {
  if (route.view === 'play') return ''
  if (route.view === 'activity') return '#activity'
  return route.round === null ? '#verify' : `#verify/${route.round}`
}
