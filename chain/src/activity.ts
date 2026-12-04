/**
 * Everything that happened on one deployment, read straight from the chain: each successful
 * transaction that called one of the round's entry functions, with its time, sender and decoded
 * round events (docs/SPEC.md §7), plus any verifier slashed in it. The node only pages transaction lists filtered by one fully
 * qualified function, so there is one oldest-first scan per entry function (in parallel), merged by
 * checkpoint. Pass the returned cursor back to fetch only newer transactions.
 */
import type { ClientWithCoreApi } from '@mysten/sui/client'
import {
  Challenged,
  CommitteeSelected,
  Finalized,
  Refunded,
  ResultSubmitted,
  Resolved,
  RoundCreated,
  SeedDrawn,
  VerifierSlashed,
  Voted,
  eventType,
} from './events'

/** The round events the activity feed decodes (pool joins and leaves are left out). */
const ROUND_EVENTS = {
  RoundCreated,
  SeedDrawn,
  Refunded,
  ResultSubmitted,
  Challenged,
  CommitteeSelected,
  Voted,
  Resolved,
  Finalized,
} as const

export type RoundEventName = keyof typeof ROUND_EVENTS

/** One decoded round event: `name` tells which fields `data` has. Every one has `round` and `round_id`. */
export type RoundEvent = {
  [K in RoundEventName]: { readonly name: K; readonly data: (typeof ROUND_EVENTS)[K]['$inferType'] }
}[RoundEventName]

/** A verifier losing part of its stake for a wrong or missing vote: emitted in the round's deciding transaction. */
export interface SlashEvent {
  readonly name: 'VerifierSlashed'
  readonly data: typeof VerifierSlashed.$inferType
}

/** What an activity transaction holds: its round events and any slash, in emitted order. */
export type ActivityEvent = RoundEvent | SlashEvent

/**
 * Every entry function that emits round events, in the order a round calls them (the tie-break for
 * transactions in the same checkpoint). A new one in `contracts/pachinko` must be added here
 * (`tests/activity.test.ts` checks this against `transactions.ts`).
 */
export const ROUND_ENTRY_FUNCTIONS = [
  'round::create_round',
  'round::draw_seed',
  'verification::submit_result',
  'verification::challenge',
  'verification::select_committee',
  'verification::vote',
  'verification::settle_dispute',
  'verification::resolve_by_admin',
  'verification::finalize',
  'round::refund_unsubmitted',
] as const

export type RoundEntryFunction = (typeof ROUND_ENTRY_FUNCTIONS)[number]

export interface ActivityTx {
  readonly digest: string
  /** The entry function whose scan found it. */
  readonly call: RoundEntryFunction
  readonly checkpoint: string | null
  /** When its checkpoint was made, or `null` if the node did not say. */
  readonly timestampMs: number | null
  readonly sender: string
  /** Its round events and slashes, in emitted order (at least one round event). */
  readonly events: readonly ActivityEvent[]
}

/** Where each entry function's scan got to (absent or `null` = nothing read yet). */
export type ActivityCursor = Readonly<Partial<Record<RoundEntryFunction, string | null>>>

export interface ActivityPage {
  /** Oldest first, each once. Only transactions with at least one round event. */
  readonly txs: readonly ActivityTx[]
  /** Pass back as `after` to fetch only what came later. */
  readonly cursor: ActivityCursor
}

/** Decodes one event if it is a round event of `packageId`, else `null`. */
export function parseRoundEvent(packageId: string, type: string, bytes: Uint8Array): RoundEvent | null {
  for (const name of Object.keys(ROUND_EVENTS) as RoundEventName[]) {
    if (eventType(packageId, name) === type) {
      return { name, data: ROUND_EVENTS[name].parse(bytes) } as RoundEvent
    }
  }
  return null
}

/** A round event or a `VerifierSlashed` of `packageId`, else `null`. */
export function parseActivityEvent(packageId: string, type: string, bytes: Uint8Array): ActivityEvent | null {
  if (type === eventType(packageId, 'VerifierSlashed')) return { name: 'VerifierSlashed', data: VerifierSlashed.parse(bytes) }
  return parseRoundEvent(packageId, type, bytes)
}

/** Oldest first: by checkpoint, then by where the call comes in a round. */
function compareTxs(a: ActivityTx, b: ActivityTx): number {
  const ca = BigInt(a.checkpoint ?? 0)
  const cb = BigInt(b.checkpoint ?? 0)
  if (ca !== cb) return ca < cb ? -1 : 1
  return ROUND_ENTRY_FUNCTIONS.indexOf(a.call) - ROUND_ENTRY_FUNCTIONS.indexOf(b.call)
}

/** `older` plus `newer`, each transaction once (a transaction calling two entry functions is found twice), oldest first. */
export function mergeActivity(older: readonly ActivityTx[], newer: readonly ActivityTx[]): ActivityTx[] {
  const seen = new Set(older.map((t) => t.digest))
  const added = newer.filter((t) => !seen.has(t.digest) && seen.add(t.digest))
  return added.length === 0 ? [...older] : [...older, ...added].sort(compareTxs)
}

/** One entry function's transactions after `after`, oldest first, and where the scan got to. */
async function scanCalls(
  client: ClientWithCoreApi,
  packageId: string,
  call: RoundEntryFunction,
  after: string | null,
): Promise<{ txs: ActivityTx[]; cursor: string | null }> {
  const txs: ActivityTx[] = []
  let cursor = after
  for (;;) {
    const page = await client.core.listTransactions({
      filter: { function: `${packageId}::${call}` },
      include: { events: true },
      after: cursor,
    })
    for (const result of page.transactions) {
      if (result.$kind !== 'Transaction') continue
      const tx = result.Transaction
      const raw = tx.events ?? []
      const events = raw.flatMap((e) => parseActivityEvent(packageId, e.eventType, e.bcs) ?? [])
      if (!events.some((e) => e.name !== 'VerifierSlashed')) continue
      txs.push({
        digest: tx.digest,
        call,
        checkpoint: tx.checkpoint,
        timestampMs: tx.timestampMs,
        sender: raw[0].sender,
        events,
      })
    }
    cursor = page.endCursor ?? cursor
    if (!page.hasNextPage) return { txs, cursor }
  }
}

/** The deployment's round transactions after `after` (all of them for `{}`), oldest first. */
export async function fetchActivity(
  client: ClientWithCoreApi,
  packageId: string,
  after: ActivityCursor = {},
): Promise<ActivityPage> {
  const scans = await Promise.all(
    ROUND_ENTRY_FUNCTIONS.map((call) => scanCalls(client, packageId, call, after[call] ?? null)),
  )
  const cursor: Partial<Record<RoundEntryFunction, string | null>> = {}
  ROUND_ENTRY_FUNCTIONS.forEach((call, i) => (cursor[call] = scans[i].cursor))
  return { txs: mergeActivity([], scans.flatMap((s) => s.txs)), cursor }
}
