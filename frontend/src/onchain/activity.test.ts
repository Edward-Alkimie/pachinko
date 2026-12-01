import { describe, expect, it } from 'vitest'
import type { ActivityEvent, ActivityTx, RoundEvent } from '@pachinko/chain'
import { involves, roundsFrom, timeAgo, walletTotals } from './activity'

const id = (byte: string) => `0x${byte.repeat(32)}`
const PLAYER = id('02')
const OPERATOR = id('0f')
const CHALLENGER = id('03')
const R1 = id('a1')
const R2 = id('a2')
const HASH = [7]

let n = 0
const tx = (sender: string, ...events: ActivityEvent[]): ActivityTx => ({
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
      ['Bet placed', '0.0100', PLAYER],
      ['Seed drawn', null, OPERATOR],
      ['Result posted', 'bond 0.0000', OPERATOR],
      ['Paid out', '0.0300', OPERATOR],
    ])
  })

  /** Round #4 of the kiana deployment: honest operator, a cheating verifier voting first, two honest votes. */
  it('marks each vote right or wrong once settled, with what the verifier earned or lost', () => {
    const BOND = '10000000'
    const TRUE = [1]
    const LIE = [9]
    const [cheater, honest1, honest2] = [id('c8'), id('94'), id('31')]
    const voted = (voter: string, hash: number[]): RoundEvent => ({
      name: 'Voted',
      data: { round: R1, round_id: '1', voter, result_hash: hash },
    })
    const steps = (txs: ActivityTx[]) => roundsFrom(txs)[0]
    const before = [
      tx(PLAYER, created(R1, 4)),
      tx(OPERATOR, {
        name: 'ResultSubmitted',
        data: { round: R1, round_id: '1', operator: OPERATOR, outcomes: [], result_hash: TRUE, bond: BOND, deadline_ms: '0' },
      }),
      tx(PLAYER, { name: 'Challenged', data: { round: R1, round_id: '1', challenger: PLAYER, bond: BOND } }),
      tx(honest1, {
        name: 'CommitteeSelected',
        data: { round: R1, round_id: '1', committee: [honest1, cheater, honest2], deadline_ms: '0' },
      }),
      tx(cheater, voted(cheater, LIE)),
    ]
    // Still open: votes read against the operator's result.
    expect(steps(before).steps.at(-1)).toMatchObject({ label: 'Verifier voted', detail: "doesn't match operator", tone: null })

    const round = steps([
      ...before,
      tx(honest1, voted(honest1, TRUE)),
      tx(
        honest2,
        voted(honest2, TRUE),
        { name: 'VerifierSlashed', data: { verifier: cheater, amount: BOND } },
        {
          name: 'Resolved',
          data: { round: R1, round_id: '1', operator_honest: true, winner: OPERATOR, award: '15000000', by_committee: true, result_hash: TRUE },
        },
        { name: 'Finalized', data: { round: R1, round_id: '1', player: PLAYER, payout: BOND, result_hash: TRUE } },
      ),
    ])
    expect(round.slashes).toEqual([{ verifier: cheater, amountMist: 10_000_000n }])
    // Half the challenger's bond (0.005) + the slashed 0.01, split between the two correct voters.
    expect(round.rewards).toEqual([
      { verifier: honest1, amountMist: 7_500_000n },
      { verifier: honest2, amountMist: 7_500_000n },
    ])
    expect(round.steps.slice(4).map((s) => [s.label, s.sender, s.detail, s.tone])).toEqual([
      ['Verifier voted', cheater, '✗ wrong · slashed −0.0100', 'bad'],
      ['Verifier voted', honest1, '✓ correct · earned +0.0075', 'good'],
      ['Verifier voted', honest2, '✓ correct · earned +0.0075', 'good'],
      ['Challenge failed', honest2, "challenger's bond lost", null],
      ['Paid out', honest2, '0.0100', null],
    ])
    expect(walletTotals([round], honest1)).toMatchObject({ played: 0, receivedMist: 7_500_000n })
    expect(walletTotals([round], cheater)).toMatchObject({ spentMist: 10_000_000n, netMist: -10_000_000n })
  })

  it("keeps a row for a verifier slashed for not voting (admin fallback), and pays no rewards", () => {
    const round = roundsFrom([
      tx(PLAYER, created(R1, 1)),
      tx(CHALLENGER, { name: 'Challenged', data: { round: R1, round_id: '1', challenger: CHALLENGER, bond: '7' } }),
      tx(
        OPERATOR,
        { name: 'VerifierSlashed', data: { verifier: id('53'), amount: '10000000' } },
        {
          name: 'Resolved',
          data: { round: R1, round_id: '1', operator_honest: false, winner: CHALLENGER, award: '14', by_committee: false, result_hash: HASH },
        },
        { name: 'Finalized', data: { round: R1, round_id: '1', player: PLAYER, payout: '0', result_hash: HASH } },
      ),
    ])[0]
    expect(round).toMatchObject({ status: 'paid', resolution: { operatorHonest: false, winner: CHALLENGER }, rewards: [] })
    expect(round.steps.slice(2).map((s) => [s.label, s.detail, s.subject])).toEqual([
      ['Verifier slashed', "didn't vote · −0.0100", id('53')],
      ['Challenge succeeded', "operator's bond lost", null],
      ['Paid out', '0.0000', null],
    ])
  })

  /** Rounds #2 and #4 of the kiana deployment: same payout, but the bonds go opposite ways. */
  it("gives the player's net, bonds included", () => {
    const BET = '10000000'
    const challenged = (round: string): RoundEvent => ({
      name: 'Challenged',
      data: { round, round_id: '1', challenger: PLAYER, bond: BET },
    })
    const resolved = (round: string, operatorHonest: boolean): RoundEvent => ({
      name: 'Resolved',
      data: {
        round,
        round_id: '1',
        operator_honest: operatorHonest,
        winner: operatorHonest ? OPERATOR : PLAYER,
        award: '15000000',
        by_committee: true,
        result_hash: HASH,
      },
    })
    const paid = (round: string): RoundEvent => ({
      name: 'Finalized',
      data: { round, round_id: '1', player: PLAYER, payout: BET, result_hash: HASH },
    })
    const [lost, won] = roundsFrom([
      tx(PLAYER, created(R1, 2)),
      tx(PLAYER, challenged(R1)),
      tx(id('52'), resolved(R1, false), paid(R1)),
      tx(PLAYER, created(R2, 4)),
      tx(PLAYER, challenged(R2)),
      tx(id('52'), resolved(R2, true), paid(R2)),
    ])
    expect(won.roundId).toBe(2n)
    expect(won.playerNet).toEqual({
      lines: [
        { label: 'Bet', mist: -10_000_000n },
        { label: 'Payout', mist: 10_000_000n },
        { label: 'Bond won', mist: 5_000_000n },
      ],
      netMist: 5_000_000n,
    })
    expect(lost.playerNet?.netMist).toBe(-10_000_000n)
    expect(roundsFrom([tx(PLAYER, created(R1, 1))])[0].playerNet).toBeNull()
  })

  it('marks refunds, and leaves out rounds whose bet it never saw', () => {
    const rounds = roundsFrom([
      tx(OPERATOR, seeded(R2)),
      tx(PLAYER, created(R1, 1)),
      tx(PLAYER, { name: 'Refunded', data: { round: R1, round_id: '1', player: PLAYER, amount: '10000000' } }),
    ])
    expect(rounds.map((r) => [r.round, r.status, r.returnedMist])).toEqual([[R1, 'refunded', 10_000_000n]])
    expect(rounds[0].playerNet?.netMist).toBe(0n)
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

  it("counts a slashed verifier's lost stake", () => {
    const slashedRounds = roundsFrom([
      tx(PLAYER, created(R1, 1)),
      tx(id('52'), { name: 'VerifierSlashed', data: { verifier: id('53'), amount: '4' } }, submitted(R1)),
    ])
    expect(slashedRounds.filter((r) => involves(r, id('53')))).toHaveLength(1)
    expect(walletTotals(slashedRounds, id('53'))).toMatchObject({ spentMist: 4n, netMist: -4n })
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
