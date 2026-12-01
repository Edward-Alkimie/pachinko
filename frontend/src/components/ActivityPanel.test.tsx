// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { ClientWithCoreApi } from '@mysten/sui/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useCurrentAccount } from '@mysten/dapp-kit-react'
import * as chain from '@pachinko/chain'
import type { ActivityTx, Deployment } from '@pachinko/chain'
import { ActivityPanel } from './ActivityPanel'

vi.mock('@pachinko/chain', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@pachinko/chain')>()),
  fetchActivity: vi.fn(),
}))
vi.mock('@mysten/dapp-kit-react', () => ({ useCurrentAccount: vi.fn() }))
vi.mock('../onchain/dappKit', () => ({ getDAppKit: () => ({}) }))

const id = (byte: string) => `0x${byte.repeat(32)}`
const ME = id('02')
const OTHER = id('03')
const DEPLOYMENT = { packageId: id('01'), houseId: id('0e') } as Deployment
const CLIENT = {} as ClientWithCoreApi

const bet = (digest: string, round: string, roundId: number, player: string): ActivityTx => ({
  digest,
  call: 'round::create_round',
  checkpoint: '1',
  timestampMs: 1_000,
  sender: player,
  events: [{ name: 'RoundCreated', data: { round, round_id: String(roundId), player, bet: '10000000', config_version: 'v' } }],
})
const paid = (digest: string, round: string, payout: string): ActivityTx => ({
  digest,
  call: 'verification::finalize',
  checkpoint: '2',
  timestampMs: 2_000,
  sender: id('0f'),
  events: [{ name: 'Finalized', data: { round, round_id: '1', player: ME, payout, result_hash: [1] } }],
})

beforeEach(() => {
  vi.mocked(chain.fetchActivity).mockResolvedValue({
    txs: [bet('BetMine', id('a1'), 1, ME), paid('PaidMine', id('a1'), '30000000'), bet('BetOther', id('a2'), 2, OTHER)],
    cursor: {},
  })
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('ActivityPanel', () => {
  it('lists every round, newest first, and opens one into its transactions', async () => {
    vi.mocked(useCurrentAccount).mockReturnValue(null)
    const onVerify = vi.fn()
    render(<ActivityPanel deployment={DEPLOYMENT} client={CLIENT} onVerify={onVerify} />)

    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('活動 · on-chain activity')
    const toggles = await screen.findAllByRole('button', { name: /#\d/ })
    expect(toggles.map((b) => b.textContent)).toEqual(['▸ #2', '▸ #1'])
    expect(screen.getByText('Paid')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Mine' })).toHaveProperty('disabled', true)

    fireEvent.click(toggles[1])
    expect(screen.getByText('Bet placed')).toBeTruthy()
    expect(screen.getByText('Paid out')).toBeTruthy()
    const txLink = screen.getByRole('link', { name: /PaidMi/ })
    expect(txLink.getAttribute('href')).toBe(`${chain.TESTNET_EXPLORER_TX}/PaidMine`)

    fireEvent.click(screen.getByRole('button', { name: 'Verify this round →' }))
    expect(onVerify).toHaveBeenCalledWith(1n)
  })

  it("narrows to the wallet's rounds with its totals", async () => {
    vi.mocked(useCurrentAccount).mockReturnValue({ address: ME } as ReturnType<typeof useCurrentAccount>)
    render(<ActivityPanel deployment={DEPLOYMENT} client={CLIENT} onVerify={() => {}} />)
    await screen.findAllByRole('button', { name: /#\d/ })

    fireEvent.click(screen.getByRole('button', { name: 'Mine' }))
    expect(screen.getAllByRole('button', { name: /#\d/ }).map((b) => b.textContent)).toEqual(['▸ #1'])
    expect(screen.getByText('+0.0200')).toBeTruthy()
    expect(screen.getByText('you')).toBeTruthy()
  })

  it('shows a read error', async () => {
    vi.mocked(useCurrentAccount).mockReturnValue(null)
    vi.mocked(chain.fetchActivity).mockRejectedValue(new Error('node down'))
    render(<ActivityPanel deployment={DEPLOYMENT} client={CLIENT} onVerify={() => {}} />)
    expect(await screen.findByText(/node down/)).toBeTruthy()
  })
})
