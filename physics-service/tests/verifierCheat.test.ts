import type { ClientWithCoreApi } from '@mysten/sui/client'
import type { Signer } from '@mysten/sui/cryptography'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as chain from '@pachinko/chain'
import { RoundStatus, type Deployment, type RoundView } from '@pachinko/chain'
import { DEFAULT_CONFIG, OUTCOME_NONE } from '@pachinko/physics'
import { lyingOutcomes, parseCheatIndex } from '../src/verifier/cheat'
import { createVerifier } from '../src/verifier/verifier'

vi.mock('@pachinko/chain', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@pachinko/chain')>()),
  fetchRound: vi.fn(),
  fetchDispute: vi.fn(),
  fetchSubmission: vi.fn(),
  signAndExecute: vi.fn(),
  voteTx: vi.fn(),
}))
vi.mock('@pachinko/physics', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@pachinko/physics')>()),
  runRound: vi.fn(() => ({ outcomes: HONEST })),
}))
vi.mock('../src/operator/roundFeed', () => ({
  createRoundFeed: () => ({ next: async () => ['0xround'] }),
}))

const HONEST = [3, 1, 4]

describe('parseCheatIndex', () => {
  it('takes a 1-based key number, or the last key when unset', () => {
    expect(parseCheatIndex('1', 3)).toBe(0)
    expect(parseCheatIndex(' 3 ', 3)).toBe(2)
    expect(parseCheatIndex(undefined, 3)).toBe(2)
    expect(parseCheatIndex('', 3)).toBe(2)
  })

  it('refuses a number outside the keys', () => {
    expect(() => parseCheatIndex('0', 3)).toThrow(/1 to 3/)
    expect(() => parseCheatIndex('4', 3)).toThrow(/1 to 3/)
    expect(() => parseCheatIndex('two', 3)).toThrow(/1 to 3/)
  })
})

describe('lyingOutcomes', () => {
  it("copies a cheating operator's result", () => {
    const forged = HONEST.map(() => OUTCOME_NONE)
    expect(lyingOutcomes(HONEST, forged)).toEqual(forged)
  })

  it('makes up a wrong result when the operator is honest', () => {
    expect(lyingOutcomes(HONEST, HONEST)).toEqual([OUTCOME_NONE, OUTCOME_NONE, OUTCOME_NONE])
  })

  it('is still wrong when every ball truly missed', () => {
    const missed = [OUTCOME_NONE, OUTCOME_NONE]
    expect(lyingOutcomes(missed, missed)).toEqual([0, OUTCOME_NONE])
  })
})

describe('createVerifier with a cheater', () => {
  const signer = (address: string) => ({ toSuiAddress: () => address }) as unknown as Signer
  const [A, B, C] = ['0xa', '0xb', '0xc']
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

  afterEach(() => vi.clearAllMocks())

  it('lets the cheater vote first, with the operator’s forged result, then the honest keys', async () => {
    const forged = HONEST.map(() => OUTCOME_NONE)
    vi.mocked(chain.fetchRound).mockResolvedValue(round)
    vi.mocked(chain.fetchDispute).mockResolvedValue({ deadlineMs: Date.now() + 60_000, committee: [A, B, C], votes: [] })
    vi.mocked(chain.fetchSubmission).mockResolvedValue({ outcomes: forged } as unknown as chain.SubmissionView)
    vi.mocked(chain.voteTx).mockImplementation((_d, _r, outcomes) => outcomes as never)
    vi.mocked(chain.signAndExecute).mockResolvedValue({ digest: 'd', events: [] } as never)

    const lines: string[] = []
    const verifier = createVerifier({
      client: {} as ClientWithCoreApi,
      signers: [signer(A), signer(B), signer(C)],
      deployment: { packageId: `0x${'01'.repeat(32)}`, house: { voteWindowMs: '60000' } } as Deployment,
      config: DEFAULT_CONFIG,
      log: (line) => lines.push(line),
      cheater: C,
    })
    await verifier.tick()

    const votes = vi.mocked(chain.signAndExecute).mock.calls.map(([, s, tx]) => [s.toSuiAddress(), tx])
    expect(votes).toEqual([
      [C, forged],
      [A, HONEST],
      [B, HONEST],
    ])
    expect(lines[0]).toMatch(/LIE vote/)
  })

  it('stops voting once two votes match: the contract takes no more', async () => {
    vi.mocked(chain.fetchRound).mockResolvedValue(round)
    vi.mocked(chain.fetchDispute).mockResolvedValue({ deadlineMs: Date.now() + 60_000, committee: [A, B, C], votes: [] })
    vi.mocked(chain.voteTx).mockImplementation((_d, _r, outcomes) => outcomes as never)
    vi.mocked(chain.signAndExecute).mockResolvedValue({ digest: 'd', events: [] } as never)

    const verifier = createVerifier({
      client: {} as ClientWithCoreApi,
      signers: [signer(A), signer(B), signer(C)],
      deployment: { packageId: `0x${'01'.repeat(32)}`, house: { voteWindowMs: '60000' } } as Deployment,
      config: DEFAULT_CONFIG,
      log: () => {},
    })
    await verifier.tick()

    expect(vi.mocked(chain.signAndExecute).mock.calls.map(([, s]) => s.toSuiAddress())).toEqual([A, B])
  })

  it('votes honestly with every key and never reads the submission without a cheater', async () => {
    vi.mocked(chain.fetchRound).mockResolvedValue(round)
    vi.mocked(chain.fetchDispute).mockResolvedValue({ deadlineMs: Date.now() + 60_000, committee: [A, B, C], votes: [] })
    vi.mocked(chain.voteTx).mockImplementation((_d, _r, outcomes) => outcomes as never)
    vi.mocked(chain.signAndExecute).mockResolvedValue({ digest: 'd', events: [] } as never)

    const verifier = createVerifier({
      client: {} as ClientWithCoreApi,
      signers: [signer(A), signer(B)],
      deployment: { packageId: `0x${'01'.repeat(32)}`, house: { voteWindowMs: '60000' } } as Deployment,
      config: DEFAULT_CONFIG,
      log: () => {},
    })
    await verifier.tick()

    expect(vi.mocked(chain.signAndExecute).mock.calls.map(([, , tx]) => tx)).toEqual([HONEST, HONEST])
    expect(chain.fetchSubmission).not.toHaveBeenCalled()
  })
})
