// @vitest-environment jsdom
/**
 * Page-level test: replay a seed from the Verify view, let the (fast-forwarded) round play out,
 * and check the board is drawn and the results appear.
 */
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_CONFIG } from '@pachinko/physics'
import App from './App'

/** jsdom has no canvas; count draw calls on a stand-in context instead. */
function stubCanvas() {
  const calls = { arc: 0 }
  const noop = () => {}
  const gradient = { addColorStop: noop }
  const ctx = new Proxy({} as Record<string, unknown>, {
    get: (_t, prop) => {
      if (prop === 'arc') return () => calls.arc++
      if (prop === 'createRadialGradient' || prop === 'createLinearGradient') return () => gradient
      return noop
    },
    set: () => true,
  })
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
    ctx as unknown as CanvasRenderingContext2D,
  )
  return calls
}

beforeEach(() => {
  // No backend in tests: every API call answers "not signed in" (403).
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({ ok: false, status: 403, json: async () => ({ detail: 'Not signed in.' }) })),
  )
  let now = 0
  vi.spyOn(performance, 'now').mockImplementation(() => now)
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) =>
    setTimeout(() => cb((now += 1000)), 0) as unknown as number,
  )
  vi.stubGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id))
})

afterEach(() => {
  cleanup()
  // Tabs write the route into the address bar; start every test on the Play view.
  window.history.replaceState(null, '', window.location.pathname)
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('App', () => {
  it('draws the board on load', () => {
    const calls = stubCanvas()
    render(<App />)
    expect(screen.getByText('Play on-chain, or verify a round, to see it on the board.')).toBeTruthy()
    expect(calls.arc).toBeGreaterThan(DEFAULT_CONFIG.pins.length) // every pin of the Sakura board, plus more
  })

  it('shows the sign-in form once the session check says signed out', async () => {
    stubCanvas()
    render(<App />)
    expect(await screen.findByRole('button', { name: 'Log in' })).toBeTruthy()
  })

  it('shows the Sakura cabinet: title topper and win display', () => {
    stubCanvas()
    render(<App />)
    const title = screen.getByRole('heading', { level: 1 })
    expect(title.textContent).toContain('PROJECT PACHINKO')
    expect(title.textContent).toContain('桜')
    expect(screen.getByText('勝 WIN')).toBeTruthy()
  })

  it('switches views with the three tabs and keeps the hash routes', () => {
    stubCanvas()
    render(<App />)
    const play = screen.getByRole('button', { name: '遊ぶ PLAY' })
    const verify = screen.getByRole('button', { name: '検証 VERIFY' })
    const activity = screen.getByRole('button', { name: '活動 ACTIVITY' })
    expect(play.getAttribute('aria-pressed')).toBe('true')

    fireEvent.click(verify)
    expect(verify.getAttribute('aria-pressed')).toBe('true')
    expect(window.location.hash).toBe('#verify')

    fireEvent.click(activity)
    expect(activity.getAttribute('aria-pressed')).toBe('true')
    expect(window.location.hash).toBe('#activity')

    fireEvent.click(play)
    expect(play.getAttribute('aria-pressed')).toBe('true')
    expect(window.location.hash).toBe('')
  })

  it('has the launch handle and a full ball tray on the Play view (disabled without a wallet)', () => {
    stubCanvas()
    render(<App />)
    const handle = screen.getByRole('button', { name: /打つ/ }) as HTMLButtonElement
    expect(handle.disabled).toBe(true)
    expect(screen.getByText('100/100')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '検証 VERIFY' }))
    expect(screen.queryByRole('button', { name: /打つ/ })).toBeNull()
    // Verify has the replay bar in the tray instead, off until a round is on the board.
    expect((screen.getByLabelText('Replay position') as HTMLInputElement).disabled).toBe(true)
  })

  it("shows this round's progress as the 検証 scroll in the right column, like the Sakura cabinet", () => {
    stubCanvas()
    render(<App />)
    const round = document.querySelector('.onchain-panel') as HTMLElement
    expect(round.closest('.col.right')).not.toBeNull()
    expect(round.closest('.col.left')).toBeNull()
    expect(screen.getByRole('heading', { name: /this round/ }).textContent).toContain('検証')
  })

  it('opens the view named in the address bar', () => {
    stubCanvas()
    window.history.replaceState(null, '', '#activity')
    render(<App />)
    expect(screen.getByRole('button', { name: '活動 ACTIVITY' }).getAttribute('aria-pressed')).toBe('true')
    window.history.replaceState(null, '', window.location.pathname)
  })

  it('replays the SPEC golden seed to the golden hash (Verify view, Replay form)', async () => {
    stubCanvas()
    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: '検証 VERIFY' }))
    const seed = '000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f'
    fireEvent.change(screen.getByLabelText('Seed'), { target: { value: seed } })
    fireEvent.change(screen.getByLabelText('Round'), { target: { value: '1' } })
    fireEvent.click(screen.getByRole('button', { name: 'Replay seed' }))
    // docs/SPEC.md §3 golden fixture: the Verify scroll shows the board's hash once the balls land.
    const golden = 'c006a20ae2ed7d4384632e8cd2d140822bb1090561f30f38e2f131ec661a3da6'
    expect(await screen.findByTitle(golden, undefined, { timeout: 30_000 })).toBeTruthy()
    expect(screen.getByTitle(seed)).toBeTruthy()
    // A pasted seed proves only check 2 (replayed in your browser).
    expect(within(screen.getByRole('list', { name: 'Checks' })).getAllByText('✓')).toHaveLength(1)
  }, 60_000)
})
