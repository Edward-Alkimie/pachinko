/**
 * "Check this browser's physics": re-runs one golden round per physics version (`selfTest`, in the
 * page's Web Worker) and compares each hash with the one every machine must get. A mismatch means
 * this browser's checks can't be trusted; `npm run replay` is the way out.
 */
import { useState } from 'react'
import type { SelfTestResult } from '@pachinko/physics'
import { shortHex } from '../lib/hex'
import { defaultChecker, type Checker } from '../replay/checker'

type State =
  | { readonly status: 'idle' | 'running' }
  | { readonly status: 'done'; readonly results: readonly SelfTestResult[] }
  | { readonly status: 'error'; readonly error: string }

export function PhysicsSelfTest({ checker = defaultChecker }: { readonly checker?: Checker }) {
  const [state, setState] = useState<State>({ status: 'idle' })

  const run = () => {
    setState({ status: 'running' })
    checker.selfTest().then(
      (results) => setState({ status: 'done', results }),
      (e: unknown) => setState({ status: 'error', error: e instanceof Error ? e.message : String(e) }),
    )
  }

  const allOk = state.status === 'done' && state.results.every((r) => r.ok)
  return (
    <div className="self-test">
      <button type="button" onClick={run} disabled={state.status === 'running'}>
        {state.status === 'running' ? 'Checking…' : "Check this browser's physics"}
      </button>
      {state.status === 'error' && <p className="error">The self-test failed: {state.error}</p>}
      {state.status === 'done' && (
        <>
          <p className={allOk ? 'hint match' : 'mismatch'}>
            {allOk
              ? 'This browser computes the same results as every other machine, so its checks can be trusted.'
              : "✗ This browser computes different results: don't trust its checks here; use npm run replay instead."}
          </p>
          <ul className="self-test-results">
            {state.results.map((r) => (
              <li key={r.version} className={r.ok ? 'match' : 'mismatch'}>
                {r.ok
                  ? `✓ ${r.version} · ${(r.ms / 1000).toFixed(1)} s`
                  : `✗ ${r.version}: got ${shortHex(r.got)}, expected ${shortHex(r.expected)}`}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  )
}
