/**
 * The 番付 ranking, worked out in the browser from the chain (docs/plans/leaderboard.md): every
 * round's player, bet and net come from the Activity feed; Django's wallet links only add names.
 * Pure, so it is easy to test.
 */
import type { RoundActivity } from '../onchain/activity'
import type { WalletLink } from '../services/auth'

export type RankBy = 'net' | 'rounds'

export interface RankRow {
  readonly rank: number
  /** Sumo rank title for the place (rankTitle). */
  readonly title: string
  readonly address: string
  /** The linked username, or the short address. */
  readonly name: string
  readonly linked: boolean
  readonly rounds: number
  readonly wageredMist: bigint
  /** Net over settled rounds (payout + bonds − bets). */
  readonly netMist: bigint
  readonly isYou: boolean
}

export interface Ranking {
  readonly top: readonly RankRow[]
  /** Your row when you played but are below the top; null otherwise (you are in `top`, or never played). */
  readonly you: RankRow | null
  /** Players ranked. */
  readonly total: number
}

/** 1 横綱 yokozuna, 2–3 大関 ōzeki, 4–5 関脇 sekiwake, 6–7 小結 komusubi, the rest 前頭 maegashira. */
export function rankTitle(rank: number): string {
  if (rank === 1) return '横綱'
  if (rank <= 3) return '大関'
  if (rank <= 5) return '関脇'
  if (rank <= 7) return '小結'
  return '前頭'
}

const shortAddress = (address: string) => `${address.slice(0, 6)}…${address.slice(-4)}`
const cmp = (a: bigint | number, b: bigint | number) => (a > b ? -1 : a < b ? 1 : 0) // descending

export function rankPlayers(
  rounds: readonly RoundActivity[],
  links: readonly WalletLink[],
  by: RankBy,
  limit: number,
  me: string | null,
): Ranking {
  const totals = new Map<string, { rounds: number; wageredMist: bigint; netMist: bigint }>()
  for (const r of rounds) {
    const key = r.player.toLowerCase()
    const t = totals.get(key) ?? { rounds: 0, wageredMist: 0n, netMist: 0n }
    t.rounds += 1
    t.wageredMist += r.betMist
    t.netMist += r.playerNet?.netMist ?? 0n
    totals.set(key, t)
  }
  const names = new Map(links.map((l) => [l.address.toLowerCase(), l.username]))
  const myKey = me?.toLowerCase() ?? null

  const order = [...totals.entries()].sort(([aAddr, a], [bAddr, b]) => {
    const first = by === 'net' ? cmp(a.netMist, b.netMist) : cmp(a.rounds, b.rounds)
    const second = by === 'net' ? cmp(a.rounds, b.rounds) : cmp(a.netMist, b.netMist)
    return first || second || (aAddr < bAddr ? -1 : aAddr > bAddr ? 1 : 0)
  })

  const rows: RankRow[] = order.map(([address, t], i) => {
    const username = names.get(address)
    return {
      rank: i + 1,
      title: rankTitle(i + 1),
      address,
      name: username ?? shortAddress(address),
      linked: username !== undefined,
      rounds: t.rounds,
      wageredMist: t.wageredMist,
      netMist: t.netMist,
      isYou: address === myKey,
    }
  })
  const top = rows.slice(0, limit)
  const mine = rows.find((r) => r.isYou) ?? null
  return { top, you: mine && mine.rank > limit ? mine : null, total: rows.length }
}
