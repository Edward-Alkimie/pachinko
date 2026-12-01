import { useState, type FormEvent } from 'react'
import type { AuthActions, AuthState } from '../hooks/useAuth'
import './AuthPanel.css'

interface Props extends AuthActions {
  readonly state: AuthState
  /** The wallet connected in the browser (dApp Kit), offered for linking; null when none. */
  readonly connectedWallet?: string | null
  /** Links `connectedWallet` (App wires the wallet's signature); absent when on-chain play is off. */
  readonly onLinkWallet?: () => void
}

const shortAddress = (address: string) => `${address.slice(0, 6)}…${address.slice(-4)}`

type Mode = 'login' | 'register'

/** Labels that change with the form mode. */
const COPY: Record<Mode, { title: string; submit: string; toggle: string; passwordAutocomplete: string }> = {
  login: { title: 'log in', submit: 'Log in', toggle: 'Need an account? Register', passwordAutocomplete: 'current-password' },
  register: {
    title: 'register',
    submit: 'Create account',
    toggle: 'Have an account? Log in',
    passwordAutocomplete: 'new-password',
  },
}

/** The red cord knot at the top of the plaque. */
const Knot = () => <span className="ema-knot" aria-hidden="true" />

/**
 * Sign-in box, drawn as a Sakura ema (wooden votive plaque). Presentational: the auth state and
 * actions come from useAuth via props, so App owns the state and tests can pass fakes.
 *
 * Signed out → 絵馬 · log in / register form (one form, two modes).
 * Signed in  → a small plaque "絵馬 · signed in as <name>" and Log out.
 */
export function AuthPanel({
  state,
  login,
  register,
  logout,
  clearError,
  unlinkWallet,
  connectedWallet = null,
  onLinkWallet,
}: Props) {
  const [mode, setMode] = useState<Mode>('login')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [localError, setLocalError] = useState<string | null>(null)

  if (state.status === 'loading') {
    return (
      <section className="auth-panel ema signed-in">
        <Knot />
        <p className="ema-note">Checking sign-in…</p>
      </section>
    )
  }

  if (state.status === 'authenticated' && state.user) {
    return (
      <section className="auth-panel ema signed-in">
        <Knot />
        <h2>
          <span lang="ja">絵馬</span> · signed in as <strong>{state.user.username}</strong>
        </h2>
        {onLinkWallet && (
          <WalletLinkRow
            linked={state.user.wallet}
            connected={connectedWallet}
            busy={state.isSubmitting}
            onLink={onLinkWallet}
            onUnlink={() => void unlinkWallet()}
          />
        )}
        {state.error && (
          <p className="error" role="alert">
            {state.error}
          </p>
        )}
        <button type="button" className="link" onClick={() => void logout()} disabled={state.isSubmitting}>
          Log out
        </button>
      </section>
    )
  }

  const copy = COPY[mode]

  const submit = (e: FormEvent) => {
    e.preventDefault()
    // Usernames never have outer spaces; passwords are sent exactly as typed.
    const name = username.trim()
    if (!name || !password) {
      setLocalError('Enter a username and password.')
      return
    }
    setLocalError(null)
    void (mode === 'login' ? login(name, password) : register(name, password))
  }

  const switchMode = () => {
    setMode(mode === 'login' ? 'register' : 'login')
    setLocalError(null)
    clearError() // old backend errors belong to the other mode
  }

  // Field messages are shown under their inputs; the general one at the bottom.
  const usernameErrors = state.fieldErrors.username ?? []
  const passwordErrors = state.fieldErrors.password ?? []
  const generalError = localError ?? state.error

  return (
    <form className="auth-panel ema" onSubmit={submit} aria-label={copy.submit}>
      <Knot />
      <h2>
        <span lang="ja">絵馬</span> · {copy.title}
      </h2>
      <label>
        Username
        <input
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          autoComplete="username"
          spellCheck={false}
          maxLength={150}
        />
      </label>
      {usernameErrors.map((m) => (
        <p key={m} className="field-error">
          {m}
        </p>
      ))}
      <label>
        Password
        <input
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete={copy.passwordAutocomplete}
          maxLength={128}
        />
      </label>
      {passwordErrors.map((m) => (
        <p key={m} className="field-error">
          {m}
        </p>
      ))}
      <button type="submit" className="red-btn" disabled={state.isSubmitting}>
        {copy.submit}
      </button>
      <button type="button" className="link" onClick={switchMode} disabled={state.isSubmitting}>
        {copy.toggle}
      </button>
      {generalError && (
        <p className="error" role="alert">
          {generalError}
        </p>
      )}
    </form>
  )
}

/**
 * The account's wallet on the signed-in plaque: the linked address (with unlink), or a button to link
 * the connected wallet, which puts the username on the 番付 ranking (docs/plans/leaderboard.md).
 */
function WalletLinkRow({
  linked,
  connected,
  busy,
  onLink,
  onUnlink,
}: {
  linked: string | null
  connected: string | null
  busy: boolean
  onLink: () => void
  onUnlink: () => void
}) {
  if (linked) {
    return (
      <p className="ema-wallet">
        wallet <span className="mono">{shortAddress(linked)}</span> ·{' '}
        <button type="button" className="link" aria-label="Unlink wallet" onClick={onUnlink} disabled={busy}>
          unlink
        </button>
      </p>
    )
  }
  if (!connected) return <p className="ema-note">Connect a wallet below to link it to this account.</p>
  return (
    <>
      <button type="button" className="red-btn" onClick={onLink} disabled={busy}>
        Link connected wallet
      </button>
      <p className="ema-note">Your wallet signs a message (no gas). Your username will show on the 番付 ranking.</p>
    </>
  )
}
