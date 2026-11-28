// @vitest-environment jsdom
/**
 * Page-level test: replay a seed from the Verify view, let the (fast-forwarded) round play out,
 * and check the board is drawn and the results appear.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App'

// The Lantern Falls machine (3D view + live arcade loop) is tested in lantern/*.test.tsx; here it is a
// stub that shows whether it is active (jsdom has no WebGL, and its loop would only slow these tests).
vi.mock('./lantern/LanternFalls', () => ({
  LanternFalls: ({ active, watch }: { active: boolean; watch: { seedHex: string; roundId: bigint } | null }) => (
    <div data-testid="lantern-falls">
      {active ? 'active' : 'paused'}
      {watch && ` · watching ${watch.seedHex.slice(0, 8)} #${watch.roundId}`}
    </div>
  ),
}))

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
  window.history.replaceState(null, '', '/') // a test that opens Verify must not start the next one there
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('App', () => {
  it('opens on the Lantern Falls machine; the v1 board appears in Verify', () => {
    const calls = stubCanvas()
    render(<App />)
    expect(screen.getByTestId('lantern-falls').textContent).toBe('active')
    expect(calls.arc).toBe(0) // no v1 board on the Play tab
    // Beside the machine: sign-in, on-chain play, the board result and "replay any seed".
    expect(screen.getByLabelText('On-chain play')).toBeTruthy()
    expect(screen.getByText('Advanced: replay any seed')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Verify' }))
    expect(screen.getByTestId('lantern-falls').textContent).toBe('paused') // kept, but paused
    expect(screen.getByText('Play on-chain, or verify a round, to see it on the board.')).toBeTruthy()
    expect(calls.arc).toBeGreaterThan(200) // 203 pins
  })

  it('shows the sign-in form once the session check says signed out', async () => {
    stubCanvas()
    render(<App />)
    expect(await screen.findByRole('button', { name: 'Log in' })).toBeTruthy()
  })

  it('replays the SPEC golden seed to the golden hash (Verify view, Replay form)', async () => {
    stubCanvas()
    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'Verify' }))
    const seed = '000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f'
    fireEvent.change(screen.getByLabelText('Seed'), { target: { value: seed } })
    fireEvent.change(screen.getByLabelText('Round'), { target: { value: '1' } })
    fireEvent.change(screen.getByLabelText('Physics'), { target: { value: 'pachinko-v0.1.0' } })
    fireEvent.click(screen.getByRole('button', { name: 'Replay seed' }))
    await waitFor(() => expect(screen.getByText('All balls are down.')).toBeTruthy(), {
      timeout: 30_000,
    })
    expect(document.querySelector('.landed')?.textContent).toBe('Landed 100 / 100')
    const values = document.querySelectorAll('.round-info .value')
    expect(values[0].getAttribute('title')).toBe(seed)
    // docs/SPEC.md §3 golden fixture
    expect(values[1].getAttribute('title')).toBe('06e86fe4ce78394b27ef1d942c164292ce763d94aa54ca20f82ccdb24b818151')
  }, 60_000)

  it('plays a Lantern Falls seed on the machine, even from the Verify view, and checks it at once', async () => {
    stubCanvas()
    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'Verify' }))
    expect(screen.getByTestId('lantern-falls').closest('[hidden]')).not.toBeNull()
    const seed = '000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f'
    fireEvent.change(screen.getByLabelText('Seed'), { target: { value: seed } })
    fireEvent.change(screen.getByLabelText('Round'), { target: { value: '1' } })
    fireEvent.click(screen.getByRole('button', { name: 'Replay seed' }))
    expect(screen.getByTestId('lantern-falls').textContent).toBe('active · watching 00010203 #1')
    expect(screen.getByTestId('lantern-falls').closest('[hidden]')).toBeNull()
    // The instant check (inline here: jsdom has no Worker) gives the v2 golden hash.
    const hash = await screen.findByText('26585731…df9c', {}, { timeout: 30_000 })
    expect(hash.getAttribute('title')).toBe('26585731fdf7e945958d410c05e4b5e189bb4426ae1912703c67dd1fc640df9c')
  }, 60_000)
})
