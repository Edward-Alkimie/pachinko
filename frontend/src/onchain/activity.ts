/**
 * (pure) The deployment's on-chain transactions (`fetchActivity`) → one entry per round, newest first,
 * for the Activity view: who bet, how much, where it stands, what it paid, and each step's transaction.
 * Also: what each round did to the player's balance, which rounds involve a wallet, and their totals.
 */
import type { ActivityTx, RoundEvent } from '@pachinko/chain'
import { formatSui } from '../game/effects'

export type ActivityStatus = 'waitingSeed' | 'seeded' | 'submitted' | 'challenged' | 'paid' | 'refunded'

export interface ActivityStep {
  readonly label: string
  /** Amount or verdict, e.g. `bond 0.0100`, `✓ correct · earned +0.0075`, or `null`. */
  readonly detail: string | null
  /** How `detail` reads for whoever the step is about: `good` (green), `bad` (red), or neutral. */
  readonly tone: 'good' | 'bad' | null
  readonly digest: string
  readonly timestampMs: number | null
  readonly sender: string
  /** Whom the step is about when that is not the sender: a verifier slashed for not voting. */
  readonly subject: string | null
}

export interface VerifierAmount {
  readonly verifier: string
  readonly amountMist: bigint
}

export interface NetLine {
  readonly label: string
  /** Signed: negative = the player paid it, positive = the player received it. */
  readonly mist: bigint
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
  /** Verifiers slashed when the challenge was settled (a wrong vote, or no vote after the admin fallback). */
  readonly slashes: readonly VerifierAmount[]
  /**
   * What each correct voter earned when the committee settled it. Not an event: the contract pays half
   * the loser's bond plus the slashed stake, split evenly, so it is worked out from the bonds and award.
   */
  readonly rewards: readonly VerifierAmount[]
  /** What the round did to the player's balance (gas aside), line by line, once final or refunded. */
  readonly playerNet: {
    readonly lines: readonly NetLine[]
    readonly netMist: bigint
  } | null
  /** Oldest first. A transaction that emitted several events (a settled challenge) gives several steps. */
  readonly steps: readonly ActivityStep[]
}

/** Amounts in steps are plain SUI numbers (the panel says "amounts in SUI" once). */
const sui = (mist: bigint | string) => formatSui(BigInt(mist))

function stepOf(event: RoundEvent): Pick<ActivityStep, 'label' | 'detail'> {
  // A vote's detail (right or wrong, earned or slashed) is filled in once the round is settled: `finishSteps`.
  switch (event.name) {
    case 'RoundCreated':
      return { label: 'Bet placed', detail: sui(event.data.bet) }
    case 'SeedDrawn':
      return { label: 'Seed drawn', detail: null }
    case 'ResultSubmitted':
      return { label: 'Result posted', detail: `bond ${sui(event.data.bond)}` }
    case 'Challenged':
      return { label: 'Challenged', detail: `bond ${sui(event.data.bond)}` }
    case 'CommitteeSelected':
      return { label: 'Committee drawn', detail: null }
    case 'Voted':
      return { label: 'Verifier voted', detail: null }
    case 'Resolved':
      return event.data.operator_honest
        ? { label: 'Challenge failed', detail: "challenger's bond lost" }
        : { label: 'Challenge succeeded', detail: "operator's bond lost" }
    case 'Finalized':
      return { label: 'Paid out', detail: sui(event.data.payout) }
    case 'Refunded':
      return { label: 'Refunded', detail: sui(event.data.amount) }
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
  operatorBondMist: bigint
  submittedHash: string | null
  /** The correct result's hash, once a challenge is settled. */
  resolvedHash: string | null
  /** Each vote: its step's index, the voter, and the hash it voted. */
  votes: { index: number; voter: string; hash: string }[]
  slashes: VerifierAmount[]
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

const hex = (bytes: readonly number[]) => bytes.map((b) => b.toString(16).padStart(2, '0')).join('')

/** Each correct voter's share: (winner's bond + loser's bond − award) + slashed stake, split evenly. */
function rewardsOf(d: Draft): VerifierAmount[] {
  const r = d.resolution
  if (!r || !r.byCommittee || d.resolvedHash === null) return []
  const correct = [...new Set(d.votes.filter((v) => v.hash === d.resolvedHash).map((v) => v.voter))]
  if (correct.length === 0) return []
  const slashed = d.slashes.reduce((sum, s) => sum + s.amountMist, 0n)
  const pool = d.operatorBondMist + d.challengeBondMist - r.awardMist + slashed
  return correct.map((verifier) => ({
    verifier,
    amountMist: pool / BigInt(correct.length),
  }))
}

/**
 * The steps with each vote's verdict filled in (correct and earned / wrong and slashed once settled;
 * against the operator's result before), and a slash shown on the voter's own row. A separate
 * "Verifier slashed" row stays only for a drawn verifier that never voted.
 */
function finishSteps(d: Draft, rewards: readonly VerifierAmount[]): ActivityStep[] {
  const amountFor = (list: readonly VerifierAmount[], who: string) => list.find((x) => x.verifier === who)?.amountMist
  const voted = new Set(d.votes.map((v) => v.voter))
  return d.steps.flatMap((step, index): ActivityStep[] => {
    if (step.subject !== null && voted.has(step.subject)) return []
    const vote = d.votes.find((v) => v.index === index)
    if (!vote) return [step]
    if (d.resolvedHash !== null) {
      if (vote.hash === d.resolvedHash) {
        const earned = amountFor(rewards, vote.voter)
        return [
          {
            ...step,
            detail: `✓ correct${earned ? ` · earned +${sui(earned)}` : ''}`,
            tone: 'good',
          },
        ]
      }
      const slashed = amountFor(d.slashes, vote.voter)
      return [
        {
          ...step,
          detail: `✗ wrong${slashed ? ` · slashed −${sui(slashed)}` : ''}`,
          tone: 'bad',
        },
      ]
    }
    if (d.submittedHash === null) return [step]
    return [
      {
        ...step,
        detail: vote.hash === d.submittedHash ? 'matches operator' : "doesn't match operator",
      },
    ]
  })
}

/**
 * Same lines as `settlement` (the Play panel): bet, payout or refund, and, if the player challenged,
 * the bond won (the award minus the player's own bond, which it only gets back) or lost.
 */
function playerNetOf(d: Draft & { player: string }): RoundActivity['playerNet'] {
  if (d.payoutMist === null && d.refundMist === null) return null
  const lines: NetLine[] = [{ label: 'Bet', mist: -d.betMist }]
  if (d.refundMist !== null) lines.push({ label: 'Refund', mist: d.refundMist })
  else if (d.payoutMist !== null) lines.push({ label: 'Payout', mist: d.payoutMist })
  if (d.challenger === d.player) {
    lines.push(
      d.resolution?.winner === d.player
        ? {
            label: 'Bond won',
            mist: d.resolution.awardMist - d.challengeBondMist,
          }
        : { label: 'Bond lost', mist: -d.challengeBondMist },
    )
  }
  return { lines, netMist: lines.reduce((sum, l) => sum + l.mist, 0n) }
}

/** Groups transactions (oldest first) by round, newest round first. Rounds with no bet seen are left out. */
export function roundsFrom(txs: readonly ActivityTx[]): RoundActivity[] {
  const drafts = new Map<string, Draft>()
  for (const tx of txs) {
    // Every event of a transaction is about one round; a slash names only the verifier.
    const key = tx.events.find((e) => e.name !== 'VerifierSlashed')?.data.round
    if (key === undefined) continue
    for (const event of tx.events) {
      const at = {
        digest: tx.digest,
        timestampMs: tx.timestampMs,
        sender: tx.sender,
      }
      if (event.name === 'VerifierSlashed') {
        const d = drafts.get(key)
        if (!d) continue
        const amountMist = BigInt(event.data.amount)
        d.slashes.push({ verifier: event.data.verifier, amountMist })
        // Dropped by finishSteps if this verifier voted: the slash then shows on its vote.
        d.steps.push({
          label: 'Verifier slashed',
          detail: `didn't vote · −${sui(amountMist)}`,
          tone: 'bad',
          ...at,
          subject: event.data.verifier,
        })
        continue
      }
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
          operatorBondMist: 0n,
          submittedHash: null,
          resolvedHash: null,
          votes: [],
          slashes: [],
          payoutMist: null,
          refundMist: null,
          steps: [],
        }
        drafts.set(key, d)
      }
      d.steps.push({ ...stepOf(event), tone: null, ...at, subject: null })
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
          d.operatorBondMist = BigInt(event.data.bond)
          d.submittedHash = hex(event.data.result_hash)
          break
        case 'Challenged':
          d.challenger = event.data.challenger
          d.challengeBondMist = BigInt(event.data.bond)
          break
        case 'CommitteeSelected':
          d.committee = event.data.committee
          break
        case 'Voted':
          d.votes.push({
            index: d.steps.length - 1,
            voter: event.data.voter,
            hash: hex(event.data.result_hash),
          })
          break
        case 'Resolved':
          d.resolution = {
            operatorHonest: event.data.operator_honest,
            winner: event.data.winner,
            awardMist: BigInt(event.data.award),
            byCommittee: event.data.by_committee,
          }
          d.resolvedHash = hex(event.data.result_hash)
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
    .map((d) => {
      const rewards = rewardsOf(d)
      return {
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
        slashes: d.slashes,
        rewards,
        playerNet: playerNetOf(d),
        steps: finishSteps(d, rewards),
      }
    })
    .sort((a, b) => (a.roundId < b.roundId ? 1 : a.roundId > b.roundId ? -1 : 0))
}

/** The wallet played, challenged, sat on the committee, was slashed, or sent any of the round's transactions. */
export function involves(round: RoundActivity, wallet: string): boolean {
  return (
    round.player === wallet ||
    round.challenger === wallet ||
    round.committee.includes(wallet) ||
    round.slashes.some((s) => s.verifier === wallet) ||
    round.steps.some((s) => s.sender === wallet)
  )
}

export interface WalletTotals {
  /** Rounds this wallet bet on. */
  readonly played: number
  /** Bets, challenge bonds and slashed verifier stake. */
  readonly spentMist: bigint
  /** Payouts, refunds, bond awards and verifier rewards received. */
  readonly receivedMist: bigint
  readonly netMist: bigint
}

/**
 * What the rounds did to the wallet's balance (gas aside), with the same lines as `settlement`:
 * bet out, challenge bond out, payout or refund in, bond award in; and, as a verifier, stake lost to
 * a slash or the reward for a correct vote. Unfinished rounds count their bet.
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
    for (const slash of r.slashes) if (slash.verifier === wallet) spentMist += slash.amountMist
    for (const reward of r.rewards) if (reward.verifier === wallet) receivedMist += reward.amountMist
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
