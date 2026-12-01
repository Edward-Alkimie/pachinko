// @vitest-environment jsdom
/**
 * AuthPanel is presentational: it gets the auth state + actions as props,
 * so these tests pass fakes and check what is shown and what gets called.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AuthState } from '../hooks/useAuth'
import { AuthPanel } from './AuthPanel'

afterEach(cleanup)

const ANONYMOUS: AuthState = {
  status: 'anonymous',
  user: null,
  isSubmitting: false,
  error: null,
  fieldErrors: {},
}

function renderPanel(
  state: Partial<AuthState> = {},
  wallet: { connectedWallet?: string | null; onLinkWallet?: () => void } = {},
) {
  const actions = {
    login: vi.fn().mockResolvedValue(undefined),
    register: vi.fn().mockResolvedValue(undefined),
    logout: vi.fn().mockResolvedValue(undefined),
    clearError: vi.fn(),
    linkWallet: vi.fn().mockResolvedValue(undefined),
    unlinkWallet: vi.fn().mockResolvedValue(undefined),
  }
  render(<AuthPanel state={{ ...ANONYMOUS, ...state }} {...actions} {...wallet} />)
  return actions
}

const fill = (username: string, password: string) => {
  fireEvent.change(screen.getByLabelText('Username'), { target: { value: username } })
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: password } })
}

describe('AuthPanel', () => {
  it('shows a loading line while the session is checked', () => {
    renderPanel({ status: 'loading' })
    expect(screen.getByText('Checking sign-in…')).toBeTruthy()
  })

  it('logs in with the typed username and password', () => {
    const { login } = renderPanel()
    fill(' kevin ', 'pw')
    fireEvent.click(screen.getByRole('button', { name: 'Log in' }))
    expect(login).toHaveBeenCalledWith('kevin', 'pw') // username trimmed, password not
  })

  it('is an ema plaque titled for its mode', () => {
    renderPanel()
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('絵馬 · log in')
    fireEvent.click(screen.getByRole('button', { name: 'Need an account? Register' }))
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('絵馬 · register')
  })

  it('switches to registration mode', () => {
    const { register, clearError } = renderPanel()
    fireEvent.click(screen.getByRole('button', { name: 'Need an account? Register' }))
    expect(clearError).toHaveBeenCalled()
    expect((screen.getByLabelText('Password') as HTMLInputElement).autocomplete).toBe('new-password')

    fill('kiana', 'pw')
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }))
    expect(register).toHaveBeenCalledWith('kiana', 'pw')
  })

  it('does not submit empty fields', () => {
    const { login } = renderPanel()
    fireEvent.click(screen.getByRole('button', { name: 'Log in' }))
    expect(login).not.toHaveBeenCalled()
    expect(screen.getByRole('alert').textContent).toMatch(/Enter a username and password/)
  })

  it('shows backend field errors next to the fields', () => {
    renderPanel({ error: 'Taken.', fieldErrors: { username: ['Taken.'], password: ['Too short.'] } })
    expect(screen.getByText('Too short.')).toBeTruthy()
    expect(screen.getAllByText('Taken.').length).toBeGreaterThan(0)
  })

  it('disables the form while submitting', () => {
    renderPanel({ isSubmitting: true })
    expect((screen.getByRole('button', { name: 'Log in' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('shows the signed-in user and logs out', () => {
    const { logout } = renderPanel({ status: 'authenticated', user: { id: 1, username: 'kevin', wallet: null } })
    expect(screen.getByText('kevin')).toBeTruthy()
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('絵馬 · signed in as kevin')
    fireEvent.click(screen.getByRole('button', { name: 'Log out' }))
    expect(logout).toHaveBeenCalled()
  })

  describe('wallet link on the signed-in plaque', () => {
    const ADDR = `0x87a6${'0'.repeat(56)}a73d`
    const signedIn = (wallet: string | null) =>
      ({ status: 'authenticated', user: { id: 1, username: 'kevin', wallet } }) as Partial<AuthState>

    it('shows the linked wallet and unlinks it', () => {
      const { unlinkWallet } = renderPanel(signedIn(ADDR), { connectedWallet: ADDR, onLinkWallet: vi.fn() })
      expect(screen.getByText('0x87a6…a73d')).toBeTruthy()
      expect(screen.queryByRole('button', { name: 'Link connected wallet' })).toBeNull()
      fireEvent.click(screen.getByRole('button', { name: 'Unlink wallet' }))
      expect(unlinkWallet).toHaveBeenCalled()
    })

    it('offers to link the connected wallet, saying the name will show on the ranking', () => {
      const onLinkWallet = vi.fn()
      renderPanel(signedIn(null), { connectedWallet: ADDR, onLinkWallet })
      expect(screen.getByText(/username will show on the 番付/)).toBeTruthy()
      fireEvent.click(screen.getByRole('button', { name: 'Link connected wallet' }))
      expect(onLinkWallet).toHaveBeenCalled()
    })

    it('asks to connect a wallet first when none is connected', () => {
      renderPanel(signedIn(null), { connectedWallet: null, onLinkWallet: vi.fn() })
      expect(screen.queryByRole('button', { name: 'Link connected wallet' })).toBeNull()
      expect(screen.getByText(/Connect a wallet below/)).toBeTruthy()
    })
  })
})
