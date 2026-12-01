/**
 * What a finished round did to the connected wallet, line by line, so the page can show the net
 * instead of a bare payout: bet out, payout in, and if this wallet challenged, the bond won (the
 * contract's award minus the wallet's own bond, which it only gets back) or lost. A refunded round
 * returns the bet.
 */
import type { OnchainState } from '../hooks/useOnchainRound'

export interface SettlementLine {
  readonly label: string
  /** Signed amount for this wallet: negative = paid, positive = received. */
  readonly mist: bigint
}

export interface Settlement {
  readonly lines: readonly SettlementLine[]
  readonly netMist: bigint
}

/** `null` until the round is final or refunded. */
export function settlement(
  state: Pick<OnchainState, 'phase' | 'payoutMist' | 'challengeDigest' | 'resolution'>,
  wallet: string | null,
  betMist: bigint,
  bondMist: bigint,
): Settlement | null {
  if (state.phase === 'refunded') {
    return { lines: [{ label: 'Bet', mist: -betMist }, { label: 'Refund', mist: betMist }], netMist: 0n }
  }
  if (state.phase !== 'final' || state.payoutMist === null) return null
  const lines: SettlementLine[] = [
    { label: 'Bet', mist: -betMist },
    { label: 'Payout', mist: state.payoutMist },
  ]
  if (state.challengeDigest) {
    const won = state.resolution !== null && wallet !== null && state.resolution.winner === wallet
    lines.push(
      won ? { label: 'Bond won', mist: state.resolution!.awardMist - bondMist } : { label: 'Bond lost', mist: -bondMist },
    )
  }
  return { lines, netMist: lines.reduce((sum, line) => sum + line.mist, 0n) }
}
