import { describe, expect, it } from 'vitest'
import type { RoundActivity } from '../onchain/activity'
import { rankPlayers, rankTitle } from './ranking'

const addr = (n: number) => `0x${n.toString(16).padStart(64, '0')}`
const A = addr(0xa)
const B = addr(0xb)
const C = addr(0xc)

let nextId = 1n
/** One round by `player`; `net` null = not settled yet. */
function round(player: string, net: bigint | null, bet = 10_000_000n): RoundActivity {
  const roundId = nextId++
  return {
    roundId,
    round: addr(Number(roundId) + 1000),
    player,
    betMist: bet,
    startedMs: 0,
    status: net === null ? 'seeded' : 'paid',
    returnedMist: null,
    challenger: null,
    challengeBondMist: 0n,
    resolution: null,
    committee: [],
    slashes: [],
    rewards: [],
    playerNet: net === null ? null : { lines: [], netMist: net },
    steps: [],
  }
}

const ROUNDS = [
  round(A, 5_000_000n),
  round(A, -10_000_000n),
  round(A, null), // A: 3 rounds, net −0.005
  round(B, 20_000_000n), // B: 1 round, net +0.02
  round(C, 0n),
  round(C, 0n), // C: 2 rounds, net 0
]

describe('rankTitle', () => {
  it('gives sumo ranks by place', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8, 50].map(rankTitle)).toEqual(['横綱', '大関', '大関', '関脇', '関脇', '小結', '小結', '前頭', '前頭'])
  })
})

describe('rankPlayers', () => {
  it('totals each wallet: rounds, wagered, and net over settled rounds', () => {
    const { top, total } = rankPlayers(ROUNDS, [], 'net', 10, null)
    expect(total).toBe(3)
    const a = top.find((r) => r.address === A)!
    expect(a.rounds).toBe(3)
    expect(a.wageredMist).toBe(30_000_000n)
    expect(a.netMist).toBe(-5_000_000n)
  })

  it('ranks by net SUI, or by rounds played (ties: the other measure, then address)', () => {
    expect(rankPlayers(ROUNDS, [], 'net', 10, null).top.map((r) => r.address)).toEqual([B, C, A])
    expect(rankPlayers(ROUNDS, [], 'rounds', 10, null).top.map((r) => r.address)).toEqual([A, C, B])
    const tie = [round(C, 1n), round(B, 1n)]
    expect(rankPlayers(tie, [], 'net', 10, null).top.map((r) => r.address)).toEqual([B, C])
  })

  it('numbers and titles the places', () => {
    const { top } = rankPlayers(ROUNDS, [], 'net', 10, null)
    expect(top.map((r) => [r.rank, r.title])).toEqual([
      [1, '横綱'],
      [2, '大関'],
      [3, '大関'],
    ])
  })

  it('names linked wallets by username, others by a short address', () => {
    const { top } = rankPlayers(ROUNDS, [{ username: 'kevin', address: B.toUpperCase().replace('0X', '0x') }], 'net', 10, null)
    expect(top[0]).toMatchObject({ name: 'kevin', linked: true })
    expect(top[1]).toMatchObject({ name: '0x0000…000c', linked: false })
  })

  it('keeps the top `limit` and pins your own row when you are below it', () => {
    const below = rankPlayers(ROUNDS, [], 'net', 2, A)
    expect(below.top.map((r) => r.address)).toEqual([B, C])
    expect(below.you).toMatchObject({ address: A, rank: 3, isYou: true })

    const inside = rankPlayers(ROUNDS, [], 'net', 2, B)
    expect(inside.top[0].isYou).toBe(true)
    expect(inside.you).toBeNull()

    expect(rankPlayers(ROUNDS, [], 'net', 2, addr(0xdead)).you).toBeNull() // never played
  })
})
