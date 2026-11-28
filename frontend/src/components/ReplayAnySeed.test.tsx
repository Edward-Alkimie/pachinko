// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_CONFIG, LANTERN_FALLS_CONFIG, type Replay, type SelfTestResult } from '@pachinko/physics'
import type { Checker } from '../replay/checker'
import { PhysicsSelfTest } from './PhysicsSelfTest'
import { ReplayAnySeed } from './ReplayAnySeed'

afterEach(cleanup)

const SEED = 'ab'.repeat(32)
const HASH = 'cd'.repeat(32)

function checker(over: Partial<Checker> = {}): Checker {
  return {
    replay: vi.fn(async (_s: string, _r: bigint, version: string): Promise<Replay> => ({
      version,
      engine: version === DEFAULT_CONFIG.version ? 'v1' : 'v2',
      endTick: 10,
      resultHash: HASH,
      balls: [
        { ballId: 0, pocket: 3, landedTick: 5, bonus: 0, flags: 0 },
        { ballId: 1, pocket: -1, landedTick: -1, bonus: 0, flags: 0 },
      ],
      score:
        version === DEFAULT_CONFIG.version
          ? null
          : { landed: 1, totalBps: 58_800, winMultiple: 2.94, storms: 1, jackpots: 0, patterns: 3 },
    })),
    selfTest: vi.fn(async () => []),
    ...over,
  }
}

const replaySeed = (version?: string) => {
  fireEvent.change(screen.getByLabelText('Seed'), { target: { value: SEED } })
  if (version) fireEvent.change(screen.getByLabelText('Physics'), { target: { value: version } })
  fireEvent.click(screen.getByRole('button', { name: 'Replay seed' }))
}

describe('ReplayAnySeed', () => {
  it('watches the seed and shows its checked result at once (Lantern Falls: with the win)', async () => {
    const onWatch = vi.fn()
    render(<ReplayAnySeed onWatch={onWatch} checker={checker()} />)
    replaySeed()
    expect(onWatch).toHaveBeenCalledWith(SEED, 1n, LANTERN_FALLS_CONFIG.version)
    expect(await screen.findByText(/landed 1 \/ 2 · 2\.94 × bet · storms 1 · patterns 3/)).toBeTruthy()
    expect(screen.getByText('cdcdcdcd…cdcd').getAttribute('title')).toBe(HASH)
  })

  it('shows the classic result without a score', async () => {
    render(<ReplayAnySeed onWatch={vi.fn()} checker={checker()} />)
    replaySeed(DEFAULT_CONFIG.version)
    expect(await screen.findByText(/^landed 1 \/ 2$/)).toBeTruthy()
  })

  it('says when the check fails', async () => {
    const failing = checker({ replay: vi.fn(async () => Promise.reject(new Error('wasm failed'))) })
    render(<ReplayAnySeed onWatch={vi.fn()} checker={failing} />)
    replaySeed()
    expect(await screen.findByText(/The check failed: wasm failed/)).toBeTruthy()
  })
})

describe('PhysicsSelfTest', () => {
  const result = (version: string, ok: boolean): SelfTestResult => ({
    version,
    ok,
    expected: 'aa'.repeat(32),
    got: ok ? 'aa'.repeat(32) : 'bb'.repeat(32),
    ms: 1234,
  })

  it('re-runs the golden rounds and says this browser agrees', async () => {
    const selfTest = vi.fn(async () => [result(DEFAULT_CONFIG.version, true), result(LANTERN_FALLS_CONFIG.version, true)])
    render(<PhysicsSelfTest checker={checker({ selfTest })} />)
    fireEvent.click(screen.getByRole('button', { name: "Check this browser's physics" }))
    expect(await screen.findByText(/This browser computes the same results as every other/)).toBeTruthy()
    expect(screen.getByText(`✓ ${LANTERN_FALLS_CONFIG.version} · 1.2 s`)).toBeTruthy()
  })

  it('warns when this browser disagrees, naming the version', async () => {
    const selfTest = vi.fn(async () => [result(DEFAULT_CONFIG.version, true), result(LANTERN_FALLS_CONFIG.version, false)])
    render(<PhysicsSelfTest checker={checker({ selfTest })} />)
    fireEvent.click(screen.getByRole('button', { name: "Check this browser's physics" }))
    expect(await screen.findByText(/This browser computes different results/)).toBeTruthy()
    expect(screen.getByText(`✗ ${LANTERN_FALLS_CONFIG.version}: got bbbbbbbb…bbbb, expected aaaaaaaa…aaaa`)).toBeTruthy()
  })
})
