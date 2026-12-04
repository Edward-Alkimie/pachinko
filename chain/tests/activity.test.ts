import { readFileSync } from 'node:fs'
import type { ClientWithCoreApi } from '@mysten/sui/client'
import { describe, expect, it } from 'vitest'
import { ROUND_ENTRY_FUNCTIONS, fetchActivity, mergeActivity, parseRoundEvent, type ActivityTx } from '../src/activity'
import { RoundCreated, SeedDrawn, VerifierJoined, VerifierSlashed, eventType } from '../src/events'

const PKG = `0x${'01'.repeat(32)}`
const id = (byte: string) => `0x${byte.repeat(32)}`
const ROUND = id('aa')
const PLAYER = id('02')
const OPERATOR = id('0f')

const created = RoundCreated.serialize({ round: ROUND, round_id: 1, player: PLAYER, bet: 10, config_version: 'v' }).toBytes()
const seeded = SeedDrawn.serialize({ round: ROUND, round_id: 1, seed: [1, 2], submit_deadline_ms: 5 }).toBytes()
const joined = VerifierJoined.serialize({ verifier: id('05'), stake: 1 }).toBytes()
const slashed = VerifierSlashed.serialize({ verifier: id('06'), amount: 4 }).toBytes()

const event = (name: 'RoundCreated' | 'SeedDrawn' | 'VerifierJoined' | 'VerifierSlashed', bcs: Uint8Array, sender = PLAYER) => ({
  eventType: eventType(PKG, name),
  bcs,
  sender,
})

type FakeTx = {
  $kind?: string
  digest: string
  checkpoint: number
  events: ReturnType<typeof event>[]
}

/**
 * A client whose listTransactions serves each function's transactions one per page. Like the SDK,
 * it refuses a cursor unless the function filter is fully qualified.
 */
function fakeClient(byCall: Record<string, FakeTx[]>): ClientWithCoreApi {
  return {
    core: {
      listTransactions: async ({ filter, after }: { filter: { function: string }; after: string | null }) => {
        const [pkg, module, fn] = filter.function.split('::')
        if (after !== null && (!module || !fn)) throw new Error('needs package::module::function')
        expect(pkg).toBe(PKG)
        const all = byCall[`${module}::${fn}`] ?? []
        const index = after === null ? 0 : Number(after) + 1
        const page = all.slice(index, index + 1)
        return {
          transactions: page.map((t) => {
            const kind = t.$kind ?? 'Transaction'
            const body = { digest: t.digest, checkpoint: String(t.checkpoint), timestampMs: t.checkpoint * 10, events: t.events }
            return { $kind: kind, [kind]: body }
          }),
          hasNextPage: index + 1 < all.length,
          endCursor: page.length ? String(index) : null,
        }
      },
    },
  } as unknown as ClientWithCoreApi
}

describe('parseRoundEvent', () => {
  it('decodes round events of this package only', () => {
    expect(parseRoundEvent(PKG, eventType(PKG, 'RoundCreated'), created)).toMatchObject({
      name: 'RoundCreated',
      data: { round: ROUND, player: PLAYER, bet: '10' },
    })
    expect(parseRoundEvent(id('09'), eventType(PKG, 'RoundCreated'), created)).toBeNull()
    expect(parseRoundEvent(PKG, eventType(PKG, 'VerifierJoined'), joined)).toBeNull()
  })
})

describe('fetchActivity', () => {
  const byCall: Record<string, FakeTx[]> = {
    'round::create_round': [
      { digest: 'bet', checkpoint: 5, events: [event('RoundCreated', created)] },
      { $kind: 'FailedTransaction', digest: 'failed', checkpoint: 6, events: [event('RoundCreated', created)] },
      { digest: 'bet2', checkpoint: 9, events: [event('RoundCreated', created)] },
    ],
    'round::draw_seed': [
      { digest: 'seed', checkpoint: 7, events: [event('SeedDrawn', seeded, OPERATOR), event('VerifierSlashed', slashed, OPERATOR)] },
      { digest: 'pool', checkpoint: 8, events: [event('VerifierJoined', joined)] },
      { digest: 'slashOnly', checkpoint: 8, events: [event('VerifierSlashed', slashed)] },
    ],
  }

  it('reads every page of every entry function, merged oldest first', async () => {
    const page = await fetchActivity(fakeClient(byCall), PKG)
    expect(page.txs.map((t) => t.digest)).toEqual(['bet', 'seed', 'bet2'])
    expect(page.txs[1]).toMatchObject({
      call: 'round::draw_seed',
      checkpoint: '7',
      timestampMs: 70,
      sender: OPERATOR,
      events: [{ name: 'SeedDrawn' }, { name: 'VerifierSlashed', data: { verifier: id('06'), amount: '4' } }],
    })
    expect(page.cursor).toMatchObject({ 'round::create_round': '2', 'round::draw_seed': '2', 'verification::vote': null })
  })

  it('continues each scan after its cursor, keeping it when nothing is new', async () => {
    const later = await fetchActivity(fakeClient(byCall), PKG, { 'round::create_round': '1', 'round::draw_seed': '2' })
    expect(later.txs.map((t) => t.digest)).toEqual(['bet2'])
    expect(later.cursor['round::draw_seed']).toBe('2')
  })
})

describe('mergeActivity', () => {
  const tx = (digest: string, checkpoint: string, call: ActivityTx['call']): ActivityTx => ({
    digest,
    call,
    checkpoint,
    timestampMs: null,
    sender: PLAYER,
    events: [],
  })

  it('keeps each transaction once, ordered by checkpoint then by its place in a round', () => {
    const older = [tx('a', '1', 'round::create_round'), tx('c', '3', 'verification::finalize')]
    const newer = [
      tx('c', '3', 'verification::vote'),
      tx('b2', '2', 'verification::submit_result'),
      tx('b1', '2', 'round::draw_seed'),
    ]
    expect(mergeActivity(older, newer).map((t) => t.digest)).toEqual(['a', 'b1', 'b2', 'c'])
    expect(mergeActivity(older, [])).toEqual(older)
  })
})

describe('ROUND_ENTRY_FUNCTIONS', () => {
  it('lists every round and verification call the transactions make, except setup and the pool', () => {
    const source = readFileSync(new URL('../src/transactions.ts', import.meta.url), 'utf8')
    const targets = [...source.matchAll(/::((?:round|verification)::\w+)`/g)].map((m) => m[1])
    const setup = [
      'round::set_config_version',
      'verification::issue_operator_cap',
      'verification::create_house',
      'verification::fund_house',
      'verification::join_pool',
      'verification::leave_pool',
    ]
    expect(targets.filter((t) => !setup.includes(t)).sort()).toEqual([...ROUND_ENTRY_FUNCTIONS].sort())
  })
})
