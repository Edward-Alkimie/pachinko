/**
 * What a finished round did to the connected wallet, line by line, so the page can show the net
 * instead of a bare payout: bet out, challenge bond out (if this wallet challenged), payout in,
 * bond award in (if this wallet won the challenge). A refunded round returns the bet; if the operator
 * had taken it (and missed its submit deadline), also 90 % of the operator's bond, and the 10 % tip
 * when this page sent the refund.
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
  state: Pick<OnchainState, 'phase' | 'payoutMist' | 'challengeDigest' | 'resolution'> &
    Partial<Pick<OnchainState, 'submitDeadlineMs' | 'refundDigest'>>,
  wallet: string | null,
  betMist: bigint,
  bondMist: bigint,
  operatorBondMist = 0n,
): Settlement | null {
  if (state.phase === 'refunded') {
    const lines: SettlementLine[] = [{ label: 'Bet', mist: -betMist }, { label: 'Refund', mist: betMist }]
    if ((state.submitDeadlineMs ?? 0) > 0) {
      // Taken by an operator that never submitted: its bond was forfeited (contract: 10 % tip to the sender).
      const tip = operatorBondMist / 10n
      lines.push({ label: 'Operator bond (forfeited)', mist: operatorBondMist - tip })
      if (state.refundDigest) lines.push({ label: 'Refund tip', mist: tip })
    }
    return { lines, netMist: lines.reduce((sum, line) => sum + line.mist, 0n) }
  }
  if (state.phase !== 'final' || state.payoutMist === null) return null
  const lines: SettlementLine[] = [{ label: 'Bet', mist: -betMist }]
  if (state.challengeDigest) lines.push({ label: 'Challenge bond', mist: -bondMist })
  lines.push({ label: 'Payout', mist: state.payoutMist })
  if (state.resolution && wallet !== null && state.resolution.winner === wallet) {
    lines.push({ label: 'Bond award', mist: state.resolution.awardMist })
  }
  return { lines, netMist: lines.reduce((sum, line) => sum + line.mist, 0n) }
}
