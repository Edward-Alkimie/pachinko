import { RoundStatus, type DisputeView, type RoundView } from '@pachinko/chain'
import { describe, expect, it } from 'vitest'
import { CLOCK_MARGIN_MS, arbiterAction, nextAction } from '../src/operator/nextAction'

const VERSION = 'pachinko-v0.1.0'

function round(status: RoundStatus, configVersion = VERSION): RoundView {
  return {
    objectId: '0x1',
    roundId: 1n,
    player: '0x2',
    configVersion,
    seed: status === RoundStatus.BetLocked ? null : new Uint8Array(32),
    betMist: 10n,
    status,
    submitDeadlineMs: 0,
  }
}

/** An open dispute with one vote per given hash byte. */
function dispute(deadlineMs: number, hashes: number[] = []): DisputeView {
  const votes = hashes.map((h, i) => ({ voter: `0x${i}`, resultHash: Uint8Array.of(h) }))
  return { deadlineMs, committee: ['0x0', '0x1', '0x2'], votes }
}

describe('operator nextAction', () => {
  it('draws the seed of a new round', () => {
    expect(nextAction(round(RoundStatus.BetLocked), null, 0, VERSION)).toEqual({ kind: 'drawSeed' })
  })

  it('submits a seeded round that uses its physics version', () => {
    expect(nextAction(round(RoundStatus.Seeded), null, 0, VERSION)).toEqual({ kind: 'submit' })
  })

  it('leaves a seeded round of another physics version alone', () => {
    const action = nextAction(round(RoundStatus.Seeded, 'pachinko-v9'), null, 0, VERSION)
    expect(action.kind).toBe('drop')
  })

  it('waits for the window (plus clock margin), then finalizes', () => {
    const deadline = 10_000
    expect(nextAction(round(RoundStatus.Submitted), deadline, deadline, VERSION)).toEqual({
      kind: 'wait',
      untilMs: deadline + CLOCK_MARGIN_MS,
    })
    expect(nextAction(round(RoundStatus.Submitted), deadline, deadline + CLOCK_MARGIN_MS, VERSION)).toEqual({
      kind: 'finalize',
    })
  })

  it('draws the committee of a challenged round while votes can still arrive', () => {
    const undrawn = { ...dispute(60_000), committee: [] }
    expect(nextAction(round(RoundStatus.Challenged), null, 0, VERSION, undrawn)).toEqual({ kind: 'drawCommittee' })
    expect(nextAction(round(RoundStatus.Challenged), null, 60_000, VERSION, undrawn).kind).toBe('wait')
  })

  it('settles a challenged round once two votes match, however late', () => {
    const challenged = round(RoundStatus.Challenged)
    expect(nextAction(challenged, null, 5, VERSION, dispute(60_000, [1, 2]))).toEqual({ kind: 'wait', untilMs: 5 })
    expect(nextAction(challenged, null, 5, VERSION, dispute(60_000, [1, 2, 1]))).toEqual({ kind: 'settle' })
    expect(nextAction(challenged, null, 99_000, VERSION, dispute(60_000, [1, 1]))).toEqual({ kind: 'settle' })
  })

  it('leaves a round the committee never decided to the admin fallback', () => {
    const late = 60_000 + CLOCK_MARGIN_MS
    expect(nextAction(round(RoundStatus.Challenged), null, late, VERSION, dispute(60_000, [1])).kind).toBe('drop')
  })

  it('drops finalized and refunded rounds', () => {
    expect(nextAction(round(RoundStatus.Finalized), null, 0, VERSION).kind).toBe('drop')
    expect(nextAction(round(RoundStatus.Refunded), null, 0, VERSION).kind).toBe('drop')
  })
})

describe('arbiter arbiterAction', () => {
  it('waits for the vote deadline (plus clock margin), then resolves as the fallback', () => {
    const deadline = 60_000
    expect(arbiterAction(round(RoundStatus.Challenged), dispute(deadline), deadline, VERSION)).toEqual({
      kind: 'wait',
      untilMs: deadline + CLOCK_MARGIN_MS,
    })
    expect(arbiterAction(round(RoundStatus.Challenged), dispute(deadline), deadline + CLOCK_MARGIN_MS, VERSION)).toEqual({
      kind: 'resolve',
    })
  })

  it('leaves a challenged round of another physics version alone', () => {
    expect(arbiterAction(round(RoundStatus.Challenged, 'pachinko-v9'), dispute(0), 0, VERSION).kind).toBe('drop')
  })

  it('never overrules a decided committee, even if nobody has settled yet', () => {
    expect(arbiterAction(round(RoundStatus.Challenged), dispute(60_000, [1, 1]), 99_000, VERSION).kind).toBe('drop')
  })

  it('drops a round the committee already settled', () => {
    expect(arbiterAction(round(RoundStatus.Finalized), null, 0, VERSION).kind).toBe('drop')
  })
})
