import { RoundStatus, type RoundHistory } from '@pachinko/chain'
import { describe, expect, it } from 'vitest'
import { parseRoute, routeHash, sealOf, verdictOf, verifyChecklist } from './verify'

describe('verifyChecklist / sealOf', () => {
  const H = 'aa'.repeat(32)
  const X = 'bb'.repeat(32)
  const settled = {
    onchain: true,
    seedDrawn: true,
    canReplay: true,
    replayHash: H,
    submittedHash: H,
    paidHash: H,
    refunded: false,
  }
  const states = (input: Parameters<typeof verifyChecklist>[0]) => verifyChecklist(input).map((c) => c.state)

  it('lists the four checks in order', () => {
    expect(verifyChecklist(settled).map((c) => c.id)).toEqual(['seed', 'replay', 'operator', 'paid'])
  })

  it('stamps the seal when all four pass', () => {
    expect(states(settled)).toEqual(['ok', 'ok', 'ok', 'ok'])
    expect(sealOf(verifyChecklist(settled))).toBe('on')
  })

  it('waits for the replay before comparing hashes', () => {
    const before = { ...settled, replayHash: null }
    expect(states(before)).toEqual(['ok', 'wait', 'wait', 'wait'])
    expect(sealOf(verifyChecklist(before))).toBe('off')
  })

  it('waits for the seed, the submission and the payout', () => {
    expect(states({ ...settled, seedDrawn: false, replayHash: null, submittedHash: null, paidHash: null })).toEqual([
      'wait',
      'wait',
      'wait',
      'wait',
    ])
    expect(states({ ...settled, paidHash: null })).toEqual(['ok', 'ok', 'ok', 'wait'])
  })

  it('marks a forged result, and turns the seal to 否', () => {
    const unchallenged = { ...settled, submittedHash: X, paidHash: X }
    expect(states(unchallenged)).toEqual(['ok', 'ok', 'bad', 'bad'])
    expect(sealOf(verifyChecklist(unchallenged))).toBe('bad')
    const caught = { ...settled, submittedHash: X } // overturned: paid on the board's result
    expect(states(caught)).toEqual(['ok', 'ok', 'bad', 'ok'])
    expect(sealOf(verifyChecklist(caught))).toBe('bad')
  })

  it('has nothing to compare for a refunded round', () => {
    const refunded = { ...settled, submittedHash: null, paidHash: null, refunded: true }
    expect(states(refunded)).toEqual(['ok', 'ok', 'na', 'na'])
    expect(sealOf(verifyChecklist(refunded))).toBe('off')
  })

  it('proves only the replay for a pasted seed', () => {
    const pasted = { ...settled, onchain: false, submittedHash: null, paidHash: null }
    expect(states(pasted)).toEqual(['na', 'ok', 'na', 'na'])
    expect(sealOf(verifyChecklist(pasted))).toBe('off')
  })

  it("can't replay a round from another physics version", () => {
    expect(states({ ...settled, canReplay: false, replayHash: null })[1]).toBe('na')
  })
})

const REPLAY = '07'.repeat(32)
const OTHER = 'ff'.repeat(32)
const bytes = (hex: string) => Array.from(Buffer.from(hex, 'hex'))

function history(paid: string | null, resolved?: { operator_honest: boolean }): RoundHistory {
  return {
    submitted: null,
    challenged: null,
    committee: null,
    votes: [],
    resolved: resolved ? ({ ...resolved } as RoundHistory['resolved']) : null,
    finalized: paid ? ({ result_hash: bytes(paid) } as RoundHistory['finalized']) : null,
    refunded: null,
  }
}

describe('verdictOf', () => {
  it('verified: paid from the replayed result, never challenged', () => {
    expect(verdictOf(RoundStatus.Finalized, history(REPLAY), REPLAY)).toBe('verified')
  })

  it('caught / upheld: a challenge was settled, and the paid result matches the replay', () => {
    expect(verdictOf(RoundStatus.Finalized, history(REPLAY, { operator_honest: false }), REPLAY)).toBe('caught')
    expect(verdictOf(RoundStatus.Finalized, history(REPLAY, { operator_honest: true }), REPLAY)).toBe('upheld')
  })

  it('unchallenged: paid from a result the replay does not give, and nobody challenged it', () => {
    expect(verdictOf(RoundStatus.Finalized, history(OTHER), REPLAY)).toBe('unchallenged')
  })

  it('paidMismatch: paid from a result the replay does not give, even after a challenge', () => {
    const challenged = { ...history(OTHER, { operator_honest: true }), challenged: {} as RoundHistory['challenged'] }
    expect(verdictOf(RoundStatus.Finalized, challenged, REPLAY)).toBe('paidMismatch')
  })

  it('refunded and in progress', () => {
    expect(verdictOf(RoundStatus.Refunded, history(null), REPLAY)).toBe('refunded')
    expect(verdictOf(RoundStatus.Challenged, history(null), REPLAY)).toBe('inProgress')
  })
})

describe('parseRoute / routeHash', () => {
  it('reads and writes the Verify route', () => {
    expect(parseRoute('#verify/12')).toEqual({ view: 'verify', round: 12n })
    expect(parseRoute('#verify')).toEqual({ view: 'verify', round: null })
    expect(parseRoute('')).toEqual({ view: 'play' })
    expect(parseRoute('#verify/abc')).toEqual({ view: 'play' })
    expect(routeHash({ view: 'verify', round: 12n })).toBe('#verify/12')
    expect(routeHash({ view: 'verify', round: null })).toBe('#verify')
    expect(routeHash({ view: 'play' })).toBe('')
  })

  it('reads and writes the Activity route', () => {
    expect(parseRoute('#activity')).toEqual({ view: 'activity' })
    expect(parseRoute('#activity/1')).toEqual({ view: 'play' })
    expect(routeHash({ view: 'activity' })).toBe('#activity')
  })
})
