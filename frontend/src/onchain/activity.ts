/**
 * (pure) The deployment's on-chain transactions (`fetchActivity`) → one entry per round, newest first,
 * for the Activity view: who bet, how much, where it stands, what it paid, and each step's transaction.
 * Also: which rounds involve a wallet, and what they did to its balance.
 */
import type { ActivityTx, RoundEvent } from '@pachinko/chain'
import { formatSui } from '../game/effects'

export type ActivityStatus = 'waitingSeed' | 'seeded' | 'submitted' | 'challenged' | 'paid' | 'refunded'

export interface ActivityStep {
  readonly label: string
  /** Amount or verdict, e.g. `0.0100 SUI`, or `null`. */
  readonly detail: string | null
  readonly digest: string
  readonly timestampMs: number | null
  readonly sender: string
}

export interface RoundActivity {
  readonly roundId: bigint
  /** The Round object's id. */
  readonly round: string
  readonly player: string
  readonly betMist: bigint
  /** When the bet was placed. */
  readonly startedMs: number | null
  readonly status: ActivityStatus
  /** What the player got back: the payout once final, the bet once refunded, else `null`. */
  readonly returnedMist: bigint | null
  readonly challenger: string | null
  readonly challengeBondMist: bigint
  /** Settled challenge: was the operator's result right, and who took the bonds. */
  readonly resolution: {
    readonly operatorHonest: boolean
    readonly winner: string
    readonly awardMist: bigint
    /** Decided by the committee's votes (else by the admin fallback). */
    readonly byCommittee: boolean
  } | null
  readonly committee: readonly string[]
  /** Oldest first. A transaction that emitted several events (a deciding vote) gives several steps. */
  readonly steps: readonly ActivityStep[]
}

const sui = (mist: bigint | string) => `${formatSui(BigInt(mist))} SUI`

function stepOf(event: RoundEvent): Pick<ActivityStep, 'label' | 'detail'> {
  switch (event.name) {
    case 'RoundCreated':
      return { label: 'Bet placed', detail: sui(event.data.bet) }
    case 'SeedDrawn':
      return { label: 'Seed drawn (Sui randomness)', detail: null }
    case 'ResultSubmitted':
      return { label: 'Operator posted result', detail: `bond ${sui(event.data.bond)}` }
    case 'Challenged':
      return { label: 'Challenged', detail: `bond ${sui(event.data.bond)}` }
    case 'CommitteeSelected':
      return { label: 'Committee drawn', detail: `${event.data.committee.length} verifiers` }
    case 'Voted':
      return { label: 'Verifier voted', detail: null }
    case 'Resolved':
      return {
        label: 'Challenge settled',
        detail: event.data.operator_honest ? 'operator was right' : 'operator was wrong',
      }
    case 'Finalized':
      return { label: 'Paid out', detail: sui(event.data.payout) }
    case 'Refunded':
      return { label: 'Bet refunded', detail: sui(event.data.amount) }
  }
}

interface Draft {
  roundId: bigint
  round: string
  player: string | null
  betMist: bigint
  startedMs: number | null
  seeded: boolean
  submitted: boolean
  challenger: string | null
  challengeBondMist: bigint
  resolution: RoundActivity['resolution']
  committee: readonly string[]
  payoutMist: bigint | null
  refundMist: bigint | null
  steps: ActivityStep[]
}

function statusOf(d: Draft): ActivityStatus {
  if (d.refundMist !== null) return 'refunded'
  if (d.payoutMist !== null) return 'paid'
  if (d.challenger !== null) return 'challenged'
  if (d.submitted) return 'submitted'
  if (d.seeded) return 'seeded'
  return 'waitingSeed'
}

/** Groups transactions (oldest first) by round, newest round first. Rounds with no bet seen are left out. */
export function roundsFrom(txs: readonly ActivityTx[]): RoundActivity[] {
  const drafts = new Map<string, Draft>()
  for (const tx of txs) {
    for (const event of tx.events) {
      const key = event.data.round
      let d = drafts.get(key)
      if (!d) {
        d = {
          roundId: BigInt(event.data.round_id),
          round: key,
          player: null,
          betMist: 0n,
          startedMs: null,
          seeded: false,
          submitted: false,
          challenger: null,
          challengeBondMist: 0n,
          resolution: null,
          committee: [],
          payoutMist: null,
          refundMist: null,
          steps: [],
        }
        drafts.set(key, d)
      }
      d.steps.push({ ...stepOf(event), digest: tx.digest, timestampMs: tx.timestampMs, sender: tx.sender })
      switch (event.name) {
        case 'RoundCreated':
          d.player = event.data.player
          d.betMist = BigInt(event.data.bet)
          d.startedMs = tx.timestampMs
          break
        case 'SeedDrawn':
          d.seeded = true
          break
        case 'ResultSubmitted':
          d.submitted = true
          break
        case 'Challenged':
          d.challenger = event.data.challenger
          d.challengeBondMist = BigInt(event.data.bond)
          break
        case 'CommitteeSelected':
          d.committee = event.data.committee
          break
        case 'Resolved':
          d.resolution = {
            operatorHonest: event.data.operator_honest,
            winner: event.data.winner,
            awardMist: BigInt(event.data.award),
            byCommittee: event.data.by_committee,
          }
          break
        case 'Finalized':
          d.payoutMist = BigInt(event.data.payout)
          break
        case 'Refunded':
          d.refundMist = BigInt(event.data.amount)
          break
      }
    }
  }
  return [...drafts.values()]
    .filter((d): d is Draft & { player: string } => d.player !== null)
    .map((d) => ({
      roundId: d.roundId,
      round: d.round,
      player: d.player,
      betMist: d.betMist,
      startedMs: d.startedMs,
      status: statusOf(d),
      returnedMist: d.refundMist ?? d.payoutMist,
      challenger: d.challenger,
      challengeBondMist: d.challengeBondMist,
      resolution: d.resolution,
      committee: d.committee,
      steps: d.steps,
    }))
    .sort((a, b) => (a.roundId < b.roundId ? 1 : a.roundId > b.roundId ? -1 : 0))
}

/** The wallet played, challenged, sat on the committee, or sent any of the round's transactions. */
export function involves(round: RoundActivity, wallet: string): boolean {
  return (
    round.player === wallet ||
    round.challenger === wallet ||
    round.committee.includes(wallet) ||
    round.steps.some((s) => s.sender === wallet)
  )
}

export interface WalletTotals {
  /** Rounds this wallet bet on. */
  readonly played: number
  /** Bets and challenge bonds paid in. */
  readonly spentMist: bigint
  /** Payouts, refunds and bond awards received. */
  readonly receivedMist: bigint
  readonly netMist: bigint
}

/**
 * What the rounds did to the wallet's balance (gas aside), with the same lines as `settlement`:
 * bet out, challenge bond out, payout or refund in, bond award in. Unfinished rounds count their bet.
 */
export function walletTotals(rounds: readonly RoundActivity[], wallet: string): WalletTotals {
  let played = 0
  let spentMist = 0n
  let receivedMist = 0n
  for (const r of rounds) {
    if (r.player === wallet) {
      played++
      spentMist += r.betMist
      receivedMist += r.returnedMist ?? 0n
    }
    if (r.challenger === wallet) spentMist += r.challengeBondMist
    if (r.resolution?.winner === wallet) receivedMist += r.resolution.awardMist
  }
  return { played, spentMist, receivedMist, netMist: receivedMist - spentMist }
}

/** `12 s ago`, `5 min ago`, `3 h ago`, `2 d ago`. */
export function timeAgo(ms: number, nowMs: number): string {
  const s = Math.max(0, Math.floor((nowMs - ms) / 1000))
  if (s < 60) return `${s} s ago`
  if (s < 3600) return `${Math.floor(s / 60)} min ago`
  if (s < 86_400) return `${Math.floor(s / 3600)} h ago`
  return `${Math.floor(s / 86_400)} d ago`
}
