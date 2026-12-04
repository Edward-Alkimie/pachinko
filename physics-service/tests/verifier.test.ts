import { RoundStatus, type DisputeView, type RoundView } from '@pachinko/chain'
import { describe, expect, it } from 'vitest'
import { CLOCK_MARGIN_MS } from '../src/operator/nextAction'
import { DRAW_GRACE_MS, verifierAction } from '../src/verifier/nextVote'

const VERSION = 'pachinko-v0.1.0'
const ME = '0xme'
const DEADLINE = 60_000

function round(status: RoundStatus, configVersion = VERSION): RoundView {
  return {
    objectId: '0x1',
    roundId: 1n,
    player: '0x2',
    configVersion,
    seed: new Uint8Array(32),
    betMist: 10n,
    status,
    submitDeadlineMs: 0,
  }
}

function dispute(committee: string[], voters: string[] = []): DisputeView {
  return { deadlineMs: DEADLINE, committee, votes: voters.map((voter) => ({ voter, resultHash: Uint8Array.of(7) })) }
}

describe('verifier verifierAction', () => {
  it('draws the committee only if the operator has not in time', () => {
    const act = (nowMs: number) => verifierAction(round(RoundStatus.Challenged), dispute([]), ME, nowMs, VERSION, DEADLINE)
    expect(act(5)).toEqual({ kind: 'wait', untilMs: 5 })
    expect(act(DRAW_GRACE_MS)).toEqual({ kind: 'select' })
    expect(act(DEADLINE).kind).toBe('done')
  })

  it('votes once when drawn', () => {
    const drawn = dispute([ME, '0xa', '0xb'])
    expect(verifierAction(round(RoundStatus.Challenged), drawn, ME, 0, VERSION, DEADLINE)).toEqual({ kind: 'vote' })
    const voted = dispute([ME, '0xa', '0xb'], [ME])
    expect(verifierAction(round(RoundStatus.Challenged), voted, ME, 0, VERSION, DEADLINE).kind).toBe('wait')
  })

  it('leaves the settlement to the operator until the vote deadline, then settles', () => {
    const decided = dispute([ME, '0xa', '0xb'], ['0xa', '0xb'])
    const anyone = DEADLINE + CLOCK_MARGIN_MS
    const act = (nowMs: number) => verifierAction(round(RoundStatus.Challenged), decided, ME, nowMs, VERSION, DEADLINE)
    expect(act(0)).toEqual({ kind: 'wait', untilMs: anyone })
    expect(act(anyone)).toEqual({ kind: 'settle' })
  })

  it('does nothing when not drawn, after the deadline, or once settled', () => {
    expect(verifierAction(round(RoundStatus.Challenged), dispute(['0xa', '0xb', '0xc']), ME, 0, VERSION, DEADLINE).kind).toBe(
      'done',
    )
    expect(verifierAction(round(RoundStatus.Challenged), dispute([ME]), ME, DEADLINE + CLOCK_MARGIN_MS, VERSION, DEADLINE).kind).toBe('done')
    expect(verifierAction(round(RoundStatus.Finalized), null, ME, 0, VERSION, DEADLINE).kind).toBe('done')
  })

  it('leaves a round of another physics version alone', () => {
    expect(verifierAction(round(RoundStatus.Challenged, 'pachinko-v9'), dispute([]), ME, 0, VERSION, DEADLINE).kind).toBe('done')
  })
})
