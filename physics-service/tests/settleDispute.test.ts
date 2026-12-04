import type { ClientWithCoreApi } from '@mysten/sui/client'
import { fromHex } from '@mysten/sui/utils'
import * as chain from '@pachinko/chain'
import { RoundStatus, type Deployment, type RoundView } from '@pachinko/chain'
import { DEFAULT_CONFIG } from '@pachinko/physics'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { settleDecidedTx } from '../src/settleDispute'

vi.mock('@pachinko/chain', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@pachinko/chain')>()),
  fetchSubmission: vi.fn(),
  settleDisputeTx: vi.fn((_d, _r, outcomes) => outcomes),
}))
vi.mock('@pachinko/physics', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@pachinko/physics')>()),
  runRound: vi.fn(() => ({ outcomes: [3, 1, 4], resultHash: 'aa' })),
}))

const round: RoundView = {
  objectId: '0xround',
  roundId: 7n,
  player: '0xp',
  configVersion: DEFAULT_CONFIG.version,
  seed: new Uint8Array(32),
  betMist: 10n,
  status: RoundStatus.Challenged,
  submitDeadlineMs: 0,
}

const settle = (...hashes: string[]) =>
  settleDecidedTx({} as ClientWithCoreApi, {} as Deployment, DEFAULT_CONFIG, round, {
    deadlineMs: 0,
    committee: [],
    votes: hashes.map((h, i) => ({ voter: `0x${i}`, resultHash: fromHex(h) })),
  })

describe('settleDecidedTx', () => {
  beforeEach(() => {
    vi.mocked(chain.fetchSubmission).mockResolvedValue({ outcomes: [0, 0, 0], resultHash: fromHex('bb') } as never)
  })

  it('settles with the replay when the committee caught a forged result', async () => {
    expect(await settle('aa', 'bb', 'aa')).toEqual([3, 1, 4])
  })

  it("settles with the operator's result when the committee upheld it", async () => {
    expect(await settle('bb', 'bb')).toEqual([0, 0, 0])
  })

  it('refuses an undecided dispute, or a decision it has no outcomes for', async () => {
    await expect(settle('aa', 'bb')).rejects.toThrow(/not decided/)
    await expect(settle('cc', 'cc')).rejects.toThrow(/vote transactions/)
  })
})
