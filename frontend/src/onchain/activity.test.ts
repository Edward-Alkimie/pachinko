import { describe, expect, it } from 'vitest'
import type { ActivityTx, RoundEvent } from '@pachinko/chain'
import { involves, roundsFrom, timeAgo, walletTotals } from './activity'

const id = (byte: string) => `0x${byte.repeat(32)}`
const PLAYER = id('02')
const OPERATOR = id('0f')
const CHALLENGER = id('03')
const R1 = id('a1')
const R2 = id('a2')
const HASH = [7]

let n = 0
const tx = (sender: string, ...events: RoundEvent[]): ActivityTx => ({
  digest: `d${++n}`,
  call: 'round::create_round',
  checkpoint: String(n),
  timestampMs: 1000 * n,
  sender,
  events,
})
const created = (round: string, roundId: number, player = PLAYER): RoundEvent => ({
  name: 'RoundCreated',
  data: { round, round_id: String(roundId), player, bet: '10000000', config_version: 'v' },
})
const seeded = (round: string): RoundEvent => ({
  name: 'SeedDrawn',
  data: { round, round_id: '1', seed: [1], submit_deadline_ms: '0' },
})
const submitted = (round: string): RoundEvent => ({
  name: 'ResultSubmitted',
  data: { round, round_id: '1', operator: OPERATOR, outcomes: [], result_hash: HASH, bond: '5', deadline_ms: '0' },
})

describe('roundsFrom', () => {
  it('groups by round, newest first, with each step and the right status', () => {
    const rounds = roundsFrom([
      tx(PLAYER, created(R1, 1)),
      tx(OPERATOR, seeded(R1)),
      tx(PLAYER, created(R2, 2)),
      tx(OPERATOR, submitted(R1)),
      tx(OPERATOR, {
        name: 'Finalized',
        data: { round: R1, round_id: '1', player: PLAYER, payout: '30000000', result_hash: HASH },
      }),
    ])
    expect(rounds.map((r) => [r.roundId, r.status, r.returnedMist])).toEqual([
      [2n, 'waitingSeed', null],
      [1n, 'paid', 30_000_000n],
    ])
    const r1 = rounds[1]
    expect(r1).toMatchObject({ player: PLAYER, betMist: 10_000_000n, startedMs: r1.steps[0].timestampMs })
    expect(r1.steps.map((s) => [s.label, s.detail, s.sender])).toEqual([
      ['Bet placed', '0.0100 SUI', PLAYER],
      ['Seed drawn (Sui randomness)', null, OPERATOR],
      ['Operator posted result', 'bond 0.0000 SUI', OPERATOR],
      ['Paid out', '0.0300 SUI', OPERATOR],
    ])
  })

  it('tracks a challenge settled by the committee in one transaction', () => {
    const [round] = roundsFrom([
      tx(PLAYER, created(R1, 1)),
      tx(OPERATOR, seeded(R1), submitted(R1)),
      tx(CHALLENGER, { name: 'Challenged', data: { round: R1, round_id: '1', challenger: CHALLENGER, bond: '7' } }),
      tx(OPERATOR, {
        name: 'CommitteeSelected',
        data: { round: R1, round_id: '1', committee: [id('51'), id('52'), id('53')], deadline_ms: '0' },
      }),
    ])
    expect(round).toMatchObject({ status: 'challenged', challenger: CHALLENGER, challengeBondMist: 7n })
    const [settled] = roundsFrom([
      tx(PLAYER, created(R1, 1)),
      tx(CHALLENGER, { name: 'Challenged', data: { round: R1, round_id: '1', challenger: CHALLENGER, bond: '7' } }),
      tx(
        id('52'),
        { name: 'Voted', data: { round: R1, round_id: '1', voter: id('52'), result_hash: HASH } },
        {
          name: 'Resolved',
          data: { round: R1, round_id: '1', operator_honest: false, winner: CHALLENGER, award: '9', by_committee: true, result_hash: HASH },
        },
        { name: 'Finalized', data: { round: R1, round_id: '1', player: PLAYER, payout: '0', result_hash: HASH } },
      ),
    ])
    expect(settled).toMatchObject({
      status: 'paid',
      returnedMist: 0n,
      resolution: { operatorHonest: false, winner: CHALLENGER, awardMist: 9n },
    })
    expect(settled.steps.slice(1).map((s) => s.label)).toEqual(['Challenged', 'Verifier voted', 'Challenge settled', 'Paid out'])
  })

  it('marks refunds, and leaves out rounds whose bet it never saw', () => {
    const rounds = roundsFrom([
      tx(OPERATOR, seeded(R2)),
      tx(PLAYER, created(R1, 1)),
      tx(PLAYER, { name: 'Refunded', data: { round: R1, round_id: '1', player: PLAYER, amount: '10000000' } }),
    ])
    expect(rounds.map((r) => [r.round, r.status, r.returnedMist])).toEqual([[R1, 'refunded', 10_000_000n]])
  })
})

describe('involves / walletTotals', () => {
  const rounds = roundsFrom([
    tx(PLAYER, created(R1, 1)),
    tx(CHALLENGER, { name: 'Challenged', data: { round: R1, round_id: '1', challenger: CHALLENGER, bond: '7' } }),
    tx(OPERATOR, {
      name: 'Resolved',
      data: { round: R1, round_id: '1', operator_honest: false, winner: CHALLENGER, award: '20', by_committee: false, result_hash: HASH },
    }),
    tx(OPERATOR, { name: 'Finalized', data: { round: R1, round_id: '1', player: PLAYER, payout: '30000000', result_hash: HASH } }),
    tx(CHALLENGER, created(R2, 2, CHALLENGER)),
  ])

  it('finds rounds by player, challenger or sender', () => {
    expect(rounds.filter((r) => involves(r, PLAYER)).map((r) => r.roundId)).toEqual([1n])
    expect(rounds.filter((r) => involves(r, CHALLENGER)).map((r) => r.roundId)).toEqual([2n, 1n])
    expect(rounds.filter((r) => involves(r, OPERATOR)).map((r) => r.roundId)).toEqual([1n])
    expect(rounds.filter((r) => involves(r, id('99')))).toEqual([])
  })

  it('adds up bets, bonds, payouts and awards', () => {
    expect(walletTotals(rounds, PLAYER)).toEqual({
      played: 1,
      spentMist: 10_000_000n,
      receivedMist: 30_000_000n,
      netMist: 20_000_000n,
    })
    expect(walletTotals(rounds, CHALLENGER)).toEqual({
      played: 1,
      spentMist: 10_000_007n,
      receivedMist: 20n,
      netMist: 20n - 10_000_007n,
    })
  })
})

describe('timeAgo', () => {
  it('picks the largest whole unit', () => {
    expect(timeAgo(0, 12_000)).toBe('12 s ago')
    expect(timeAgo(0, 5 * 60_000)).toBe('5 min ago')
    expect(timeAgo(0, 3 * 3_600_000)).toBe('3 h ago')
    expect(timeAgo(0, 2 * 86_400_000)).toBe('2 d ago')
    expect(timeAgo(10, 0)).toBe('0 s ago')
  })
})
