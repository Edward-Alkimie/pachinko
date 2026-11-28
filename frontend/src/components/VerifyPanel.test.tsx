// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { ClientWithCoreApi } from '@mysten/sui/client'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import * as chain from '@pachinko/chain'
import { RoundStatus, toOnchainBalls, type Deployment, type OnchainBall, type RoundHistory } from '@pachinko/chain'
import { DEFAULT_CONFIG, LANTERN_FALLS_CONFIG, NEVER_LANDED, initPhysics, parseSeed, runRoundV2 } from '@pachinko/physics'
import type { WatchOnBoard } from '../hooks/useVerifyRound'
import { inlineChecker } from '../replay/checker'
import { VerifyPanel } from './VerifyPanel'

vi.mock('@pachinko/chain', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@pachinko/chain')>()),
  findRoundByNumber: vi.fn(),
  fetchRound: vi.fn(),
  fetchRoundHistory: vi.fn(),
}))

// docs/SPEC.md §3 golden fixture: seed 000102…1f, round 1.
const GOLDEN_SEED = Uint8Array.from({ length: 32 }, (_, i) => i)
const GOLDEN_SEED_HEX = '000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f'
const GOLDEN_HASH = '06e86fe4ce78394b27ef1d942c164292ce763d94aa54ca20f82ccdb24b818151'
const DEPLOYMENT = { packageId: `0x${'01'.repeat(32)}` } as Deployment
const hashBytes = (hex: string) => Array.from(Buffer.from(hex, 'hex'))

/** The Lantern Falls (v2) records of the golden seed, round 1. */
let goldenBalls: OnchainBall[] = []
beforeAll(async () => {
  await initPhysics()
  goldenBalls = [...runRoundV2(parseSeed(GOLDEN_SEED_HEX), 1n, LANTERN_FALLS_CONFIG).balls]
}, 60_000)

function mockRound({ version = DEFAULT_CONFIG.version, submitted = null as OnchainBall[] | null } = {}) {
  vi.mocked(chain.findRoundByNumber).mockResolvedValue({ round: '0xab', bet: '10' } as Awaited<
    ReturnType<typeof chain.findRoundByNumber>
  >)
  vi.mocked(chain.fetchRound).mockResolvedValue({
    objectId: '0xab',
    roundId: 1n,
    player: `0x${'02'.repeat(32)}`,
    configVersion: version,
    seed: GOLDEN_SEED,
    betMist: 0n,
    status: RoundStatus.Finalized,
    submitDeadlineMs: 0,
    takeDeadlineMs: 0,
  })
  vi.mocked(chain.fetchRoundHistory).mockResolvedValue({
    submitted: submitted ? { balls: Array.from(toOnchainBalls(submitted)), result_hash: hashBytes('bb'.repeat(32)) } : null,
    challenged: null,
    committee: null,
    votes: [],
    resolved: null,
    finalized: { result_hash: hashBytes(GOLDEN_HASH), payout: '10' },
    refunded: null,
  } as unknown as RoundHistory)
}

function renderPanel(boardBusy: boolean, watch = vi.fn<WatchOnBoard>(async () => GOLDEN_HASH)) {
  render(
    <VerifyPanel
      deployment={DEPLOYMENT}
      client={{} as ClientWithCoreApi}
      initialRound={1n}
      onRoundChange={vi.fn()}
      watchOnBoard={watch}
      boardBusy={boardBusy}
      onClaim={vi.fn()}
      checker={inlineChecker}
    />,
  )
  return watch
}

afterEach(cleanup)

describe('VerifyPanel', () => {
  it('checks the round by itself, without playing the board, and shows the verdict', async () => {
    mockRound()
    const watch = renderPanel(false)
    expect(await screen.findByText(/Verified: the operator's result matches this page's check/)).toBeTruthy()
    expect(watch).not.toHaveBeenCalled()
    // "This page's check" and "Paid on" both show the golden hash; the payout is marked ✓.
    expect(screen.getAllByText('06e86fe4…8151')).toHaveLength(2)
    expect(screen.getByText('✓')).toBeTruthy()
  }, 30_000)

  it('plays the round on the board when asked; a busy board warns that watching stops its round', async () => {
    mockRound()
    const watch = renderPanel(true)
    await screen.findByText(/Verified/)
    expect(screen.getByText(/watching stops it/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Watch it on the board' }))
    expect(watch).toHaveBeenCalledWith(GOLDEN_SEED_HEX, 1n, DEFAULT_CONFIG.version)
    expect(await screen.findByText(/The board's replay landed the same way/)).toBeTruthy()
  }, 30_000)

  it('says when a watch gives a different hash from the check (a broken browser)', async () => {
    mockRound()
    renderPanel(false, vi.fn<WatchOnBoard>(async () => 'cc'.repeat(32)))
    await screen.findByText(/Verified/)
    fireEvent.click(screen.getByRole('button', { name: 'Watch it on the board' }))
    expect(await screen.findByText(/differs from this page's check/)).toBeTruthy()
  }, 30_000)

  it('names the balls where any field of the submitted record differs from the check', async () => {
    const landed = goldenBalls.findIndex((b) => b.pocket >= 0)
    const forged = goldenBalls.map((b, i) =>
      i === 3 ? { ...b, bonus: b.bonus + 7 } : i === landed ? { pocket: -1, bonus: 0, flags: 0, landedTick: NEVER_LANDED } : b,
    )
    mockRound({ version: LANTERN_FALLS_CONFIG.version, submitted: forged })
    renderPanel(false)
    expect(await screen.findByText(/2 of 100 balls differ/, {}, { timeout: 30_000 })).toBeTruthy()
    expect(screen.getByText(new RegExp(`^ball 3: submitted .*${forged[3].bonus} bonus.* · check `))).toBeTruthy()
    expect(screen.getByText(new RegExp(`^ball ${landed}: submitted lost · check pocket ${goldenBalls[landed].pocket}`))).toBeTruthy()
  }, 60_000)

  it('says all balls match when the submitted records are the check', async () => {
    mockRound({ version: LANTERN_FALLS_CONFIG.version, submitted: goldenBalls })
    renderPanel(false)
    expect(await screen.findByText('all 100 balls match the check', {}, { timeout: 30_000 })).toBeTruthy()
  }, 60_000)

  it('checks a Lantern Falls round with v2 physics and watches it on Lantern Falls', async () => {
    mockRound({ version: LANTERN_FALLS_CONFIG.version })
    const watch = renderPanel(false)
    expect(await screen.findByText(/pachinko-v0.2.0 · checked in/, {}, { timeout: 30_000 })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Watch it on Lantern Falls' }))
    expect(watch).toHaveBeenCalledWith(GOLDEN_SEED_HEX, 1n, LANTERN_FALLS_CONFIG.version)
    expect(screen.getByText(`npm run replay -- 00010203…1e1f 1 --physics ${LANTERN_FALLS_CONFIG.version}`)).toBeTruthy()
  }, 60_000)

  it('cannot check a round of a physics version this page does not have', async () => {
    mockRound({ version: 'pachinko-v9' })
    renderPanel(false)
    expect(await screen.findByText(/uses physics pachinko-v9, which this page does not have/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Watch it/ })).toBeNull()
  }, 30_000)

  it('shows the seed and hashes shortened, and copies the full seed', async () => {
    mockRound()
    const writeText = vi.fn(async () => {})
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    renderPanel(true)
    const seed = await screen.findByText('00010203…1e1f')
    expect(seed.getAttribute('title')).toBe(GOLDEN_SEED_HEX)
    expect((await screen.findAllByText('06e86fe4…8151'))[0].getAttribute('title')).toBe(GOLDEN_HASH)
    expect(screen.getByText('npm run replay -- 00010203…1e1f 1')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Copy seed' }))
    expect(writeText).toHaveBeenCalledWith(GOLDEN_SEED_HEX)
    expect(await screen.findByText('Copied')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Copy replay command' }))
    expect(writeText).toHaveBeenLastCalledWith(`npm run replay -- ${GOLDEN_SEED_HEX} 1`)
  }, 30_000)
})
