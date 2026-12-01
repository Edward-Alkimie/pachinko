import { describe, expect, it } from 'vitest'
import { settlement } from './settlement'

const BET = 10n
const BOND = 10n
const ME = '0xme'

describe('settlement', () => {
  it('is empty until the round is final', () => {
    const state = { phase: 'verifying' as const, payoutMist: null, challengeDigest: null, resolution: null }
    expect(settlement(state, ME, BET, BOND)).toBeNull()
  })

  it('unchallenged: bet out, payout in', () => {
    const state = { phase: 'final' as const, payoutMist: 0n, challengeDigest: null, resolution: null }
    expect(settlement(state, ME, BET, BOND)).toEqual({
      lines: [
        { label: 'Bet', mist: -10n },
        { label: 'Payout', mist: 0n },
      ],
      netMist: -10n,
    })
  })

  it('won challenge: true payout in, plus the bond won (award minus own bond)', () => {
    const state = {
      phase: 'final' as const,
      payoutMist: 10n,
      challengeDigest: 'TX',
      resolution: { operatorHonest: false, winner: ME, awardMist: 15n, byCommittee: true },
    }
    expect(settlement(state, ME, BET, BOND)).toEqual({
      lines: [
        { label: 'Bet', mist: -10n },
        { label: 'Payout', mist: 10n },
        { label: 'Bond won', mist: 5n },
      ],
      netMist: 5n,
    })
  })

  it('lost challenge: the bond is gone', () => {
    const state = {
      phase: 'final' as const,
      payoutMist: 10n,
      challengeDigest: 'TX',
      resolution: { operatorHonest: true, winner: '0xoperator', awardMist: 15n, byCommittee: true },
    }
    expect(settlement(state, ME, BET, BOND)?.netMist).toBe(-10n)
    expect(settlement(state, ME, BET, BOND)?.lines.at(-1)).toEqual({ label: 'Bond lost', mist: -10n })
  })

  it('refunded: the bet comes back, net zero', () => {
    const state = { phase: 'refunded' as const, payoutMist: null, challengeDigest: null, resolution: null }
    expect(settlement(state, ME, BET, BOND)).toEqual({
      lines: [
        { label: 'Bet', mist: -10n },
        { label: 'Refund', mist: 10n },
      ],
      netMist: 0n,
    })
  })
})
