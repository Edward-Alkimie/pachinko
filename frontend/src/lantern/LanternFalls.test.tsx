// @vitest-environment jsdom
/**
 * The Play tab's machine with a hand-driven clock: keys and buttons play the arcade, "Watch a
 * 100-ball round" steps a seeded round, and nothing moves while the tab is inactive.
 * The three.js view is a stub (jsdom has no WebGL).
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LanternHud } from './LanternHud'
import { LanternFalls } from './LanternFalls'
import type { ArcadeState } from './arcade'
import type { LanternGame } from './useLanternFalls'

vi.mock('./LanternFallsView', () => ({ default: () => <div data-testid="lantern-view" /> }))

let frames: FrameRequestCallback[] = []
let now = 0

/** Runs `count` animation frames of `ms` each. */
async function advance(count: number, ms = 1000 / 60) {
  await act(async () => {
    for (let i = 0; i < count; i++) {
      const due = frames
      frames = []
      now += ms
      for (const cb of due) cb(now)
    }
  })
}

beforeEach(() => {
  frames = []
  now = 0
  vi.spyOn(performance, 'now').mockImplementation(() => now)
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb))
  vi.stubGlobal('cancelAnimationFrame', () => {})
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const key = (k: string, type: 'keyDown' | 'keyUp' = 'keyDown') => fireEvent[type](window, { key: k })

describe('LanternFalls (Play tab machine)', () => {
  it('plays the arcade with Godot keys: Space launches, ↑ raises the bet, R starts over', async () => {
    render(<LanternFalls active />)
    expect(await screen.findByText('Credits: 200', {}, { timeout: 30_000 })).toBeTruthy()
    expect(await screen.findByTestId('lantern-view')).toBeTruthy()

    key(' ')
    await advance(2)
    key(' ', 'keyUp')
    await advance(1)
    expect(screen.getByText('Credits: 199')).toBeTruthy()
    expect(screen.getByText(/marbles in play: 1/)).toBeTruthy()

    key('ArrowUp')
    await advance(1)
    expect(screen.getByText(/Bet: 2 per marble/)).toBeTruthy()

    key('r')
    await advance(1)
    expect(screen.getByText('Credits: 200')).toBeTruthy()
  }, 60_000)

  it('watches a seeded 100-ball round, then goes back to the arcade', async () => {
    render(<LanternFalls active />)
    await screen.findByText('Credits: 200', {}, { timeout: 30_000 })
    fireEvent.click(screen.getByRole('button', { name: 'Watch a 100-ball round' }))
    await advance(1)
    expect(screen.getByText('Round #1')).toBeTruthy()
    await advance(30)
    expect(screen.getByText(/Launched [1-9]\d* \/ 100/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Back to arcade' }))
    await advance(1)
    expect(screen.getByText('Credits: 200')).toBeTruthy()
  }, 60_000)

  it('plays a requested round (Verify / replay any seed) and reports leaving it early', async () => {
    const seedHex = '0001020304050607'.repeat(4)
    const onRoundEnd = vi.fn()
    render(<LanternFalls active watch={{ seedHex, roundId: 7n, key: 1 }} onRoundEnd={onRoundEnd} />)
    await screen.findByText('Credits: 200', {}, { timeout: 30_000 }).catch(() => {})
    await advance(1)
    expect(await screen.findByText('Round #7', {}, { timeout: 30_000 })).toBeTruthy()
    expect(screen.getByTitle(seedHex)).toBeTruthy()
    await advance(10)
    fireEvent.click(screen.getByRole('button', { name: 'Back to arcade' }))
    await advance(1)
    expect(onRoundEnd).toHaveBeenCalledWith({ seedHex, roundId: 7n, resultHash: null, tag: 1 })
    expect(screen.getByText('Credits: 200')).toBeTruthy()
  }, 60_000)

  it('ignores keys and stands still while the tab is not active', async () => {
    const { rerender } = render(<LanternFalls active />)
    await screen.findByText('Credits: 200', {}, { timeout: 30_000 })
    rerender(<LanternFalls active={false} />)
    key(' ')
    await advance(5)
    expect(screen.getByText('Credits: 200')).toBeTruthy()
    expect(screen.getByText(/marbles in play: 0/)).toBeTruthy()
  }, 60_000)
})

const ARCADE: ArcadeState = {
  credits: 321,
  bet: 3,
  jackpot: 640,
  inPlay: 4,
  lanterns: 2,
  lanternsForStorm: 4,
  storm: true,
  stormLeft: 12,
  stormTotal: 90,
  litPockets: [true, false, false, true, false, false, false],
  testMode: true,
  pocketCounts: [1, 0, 0, 3, 0, 0, 0],
  totalLanded: 4,
  message: 'Every pocket pays.',
  last: 'HOARD — won 30',
}

function hudGame(overrides: Partial<LanternGame> = {}) {
  const actions = {
    trigger: vi.fn(),
    bet: vi.fn(),
    reset: vi.fn(),
    toggleTest: vi.fn(),
    clearStats: vi.fn(),
    watchRound: vi.fn(),
    watchSeed: vi.fn(),
    backToArcade: vi.fn(),
    toggleFast: vi.fn(),
  }
  return { game: { mode: 'arcade', arcade: ARCADE, round: null, speed: 4, actions, ...overrides } as LanternGame, actions }
}

describe('LanternHud', () => {
  it('shows the Godot panel: credits, bet, jackpot, lanterns, storm, runes and landing stats', () => {
    render(<LanternHud game={hudGame().game} />)
    expect(screen.getByText('Credits: 321')).toBeTruthy()
    expect(screen.getByText(/Bet: 3 per marble · marbles in play: 4/)).toBeTruthy()
    expect(screen.getByText('GRAND LANTERN JACKPOT: 640')).toBeTruthy()
    expect(screen.getByText('Tower lanterns: ● ● ○ ○')).toBeTruthy()
    expect(screen.getByText(/STORM MODE — 12 marbles left \(won 90\)/)).toBeTruthy()
    expect(screen.getByLabelText('Pockets hit this storm').querySelectorAll('.lit')).toHaveLength(2)
    expect(screen.getByText(/HOARD 75%/)).toBeTruthy()
    expect(screen.getByText(/\[TEST MODE ×4\]/)).toBeTruthy()
  })

  it('buttons do what the keys do', () => {
    const { game, actions } = hudGame()
    render(<LanternHud game={game} />)
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Launch' }))
    fireEvent.pointerUp(screen.getByRole('button', { name: 'Launch' }))
    expect(actions.trigger.mock.calls).toEqual([[true], [false]])
    fireEvent.click(screen.getByRole('button', { name: 'Raise bet' }))
    expect(actions.bet).toHaveBeenCalledWith(1)
    fireEvent.click(screen.getByRole('button', { name: 'Watch a 100-ball round' }))
    expect(actions.watchRound).toHaveBeenCalled()
  })

  it('minimizes to one line', () => {
    render(<LanternHud game={hudGame().game} />)
    fireEvent.click(screen.getByRole('button', { name: 'Minimize panel' }))
    expect(screen.getByText('321 credits · bet 3 · ●●○○ · jackpot 640 · ⚡ STORM')).toBeTruthy()
  })
})
