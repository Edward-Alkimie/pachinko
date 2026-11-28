/**
 * Main page. The Play tab opens with the Lantern Falls machine (lantern/LanternFalls: the 3D view,
 * arcade mode and "Watch a 100-ball round", physics v2). Below it: on-chain play, the Verify view
 * (with the Replay form), the classic v1 board and the result panel. On-chain rounds are Lantern Falls
 * (physics v2): they play on the machine; the v1 board shows only in Verify or for a classic replay.
 *
 * Watching a round picks the machine by its physics version (`watchRound`): v1 plays on the board
 * (useRound), v2 on Lantern Falls (a `WatchRequest`; the machine also shows in Verify while it plays
 * one). Checks don't wait for either: VerifyPanel and ReplayAnySeed re-run the seed in a Web Worker.
 * Layout: the machine (and the v1 board) in the main column; sign-in, on-chain play, the Verify panel,
 * the result and "replay any seed" in the side column (below on narrow screens).
 *
 * Everything shown is derived from useRound's { result, tick }:
 *   - balls on the canvas = the recorded frame for the current tick
 *   - tally               = balls whose landing tick has passed
 *   - hash                = shown once playback finishes
 *
 * The board is the reference result: simulated here from the seed, it is what the operator must report.
 * The panels pass on each operator claim they read (`reportClaim`, keyed by seed + round, so a custom
 * seed never matches); the Board result shows it next to the board's counts once the balls are down.
 *
 * Sign-in (useAuth + AuthPanel) sits above the controls. Playing does not
 * need an account yet; rounds will be tied to the signed-in user later.
 *
 * OnchainPanel plays a round on Sui testnet: the wallet bets, and once the seed is on-chain
 * `playOnchain` plays it on Lantern Falls and checks it with the page's checker, whose result hash
 * the panel compares with the submitted one (and offers a challenge on a mismatch).
 *
 * Two views share the board: Play (above) and Verify: VerifyPanel checks any round from the chain
 * (`#verify/<round>` links to it), and the Replay form re-runs any seed, on-chain or not. Both views
 * stay mounted, so switching never stops an on-chain round being followed.
 */
import { useCallback, useMemo, useRef, useState } from 'react'
import { DEFAULT_CONFIG, LANTERN_FALLS_CONFIG, engineFor } from '@pachinko/physics'
import { AuthPanel } from './components/AuthPanel'
import { OnchainPanel } from './components/OnchainPanel'
import { ResultPanel } from './components/ResultPanel'
import { LanternFalls, type WatchRequest } from './lantern/LanternFalls'
import type { RoundEnd } from './lantern/useLanternFalls'
import { PhysicsSelfTest } from './components/PhysicsSelfTest'
import { ReplayAnySeed } from './components/ReplayAnySeed'
import { VerifyPanel } from './components/VerifyPanel'
import { PachinkoCanvas } from './game/PachinkoCanvas'
import { tallyAt } from './game/playback'
import { useAuth } from './hooks/useAuth'
import { useRound } from './hooks/useRound'
import { ONCHAIN } from './onchain/deployment'
import { getDAppKit } from './onchain/dappKit'
import { parseRoute, routeHash, type Route } from './onchain/verify'
import { defaultChecker } from './replay/checker'
import './App.css'

/** The classic board's physics (v1): replays of old rounds and "Classic board" seeds. */
const CONFIG = DEFAULT_CONFIG

const claimKey = (seedHex: string, roundId: bigint) => `${seedHex}:${roundId}`

/** Shows `route` in the address bar without adding a history entry. */
function showRoute(route: Route) {
  window.history.replaceState(null, '', routeHash(route) || window.location.pathname)
}

function App() {
  const { state: authState, ...authActions } = useAuth()
  const [route, setRoute] = useState<Route>(() => parseRoute(window.location.hash))
  // The Verify view reads with the wallet kit's chain client (created once).
  const verify = useMemo(
    () => (ONCHAIN.enabled ? { deployment: ONCHAIN.deployment, client: getDAppKit().getClient() } : null),
    [],
  )
  const goTo = (next: Route) => {
    setRoute(next)
    showRoute(next)
  }
  // The operator's claimed outcomes per round, keyed by seed + round.
  const [claims, setClaims] = useState<Record<string, readonly number[]>>({})
  const reportClaim = useCallback((seedHex: string, roundId: bigint, outcomes: readonly number[]) => {
    const key = claimKey(seedHex, roundId)
    setClaims((c) => (c[key] ? c : { ...c, [key]: outcomes }))
  }, [])
  const { state, start } = useRound(CONFIG)
  const { result, tick, status } = state
  const isBusy = status === 'simulating'
  // On-chain rounds also need the replay's hash, to compare with the chain. It arrives when
  // playback ends, so the match / mismatch never shows before the balls have landed.
  const playReplay = useCallback(
    async (seedHex: string, roundId: bigint) => (await start(seedHex, roundId))?.resultHash ?? null,
    [start],
  )

  // A v2 round being watched on Lantern Falls; `pending` resolves its watcher when it ends.
  const [lanternWatch, setLanternWatch] = useState<WatchRequest | null>(null)
  const watchKey = useRef(0)
  const pending = useRef<{ key: number; resolve: (hash: string | null) => void } | null>(null)
  const watchOnLantern = useCallback((seedHex: string, roundId: bigint) => {
    pending.current?.resolve(null) // replaced before it finished
    const key = ++watchKey.current
    setLanternWatch({ seedHex, roundId, key })
    return new Promise<string | null>((resolve) => {
      pending.current = { key, resolve }
    })
  }, [])
  const lanternRoundEnded = useCallback((end: RoundEnd) => {
    if (end.tag !== null && pending.current?.key === end.tag) {
      pending.current.resolve(end.resultHash)
      pending.current = null
    }
    // Left before it finished (back to arcade / a new round): the machine goes back to its own tab.
    if (end.resultHash === null) setLanternWatch((w) => (w && w.key === end.tag ? null : w))
  }, [])
  /** Watches a round on the machine of its physics version; resolves with its hash once the balls land. */
  const watchRound = useCallback(
    (seedHex: string, roundId: bigint, version: string) =>
      engineFor(version) === 'v2' ? watchOnLantern(seedHex, roundId) : playReplay(seedHex, roundId),
    [watchOnLantern, playReplay],
  )
  const lanternShown = route.view === 'play' || lanternWatch !== null
  // An on-chain round (Lantern Falls): it plays on the machine to watch, while the page's checker
  // gives its hash in seconds, inside the challenge window (watching takes minutes).
  const playOnchain = useCallback(
    async (seedHex: string, roundId: bigint) => {
      void watchOnLantern(seedHex, roundId)
      try {
        return (await defaultChecker.replay(seedHex, roundId, LANTERN_FALLS_CONFIG.version)).resultHash
      } catch {
        return null // shown as "not checked"; Replay again retries
      }
    },
    [watchOnLantern],
  )

  const claim = state.seedHex && state.roundId !== null ? (claims[claimKey(state.seedHex, state.roundId)] ?? null) : null
  const tally = result
    ? tallyAt(result.outcomes, result.landedAtTick, tick, CONFIG.pockets.length)
    : { perPocket: CONFIG.pockets.map(() => 0), landed: 0 }

  return (
    <main className="app">
      <header>
        <h1>Project Pachinko</h1>
        <p className="meta">
          Lantern Falls (physics v2) · on-chain rounds: {LANTERN_FALLS_CONFIG.version}, {LANTERN_FALLS_CONFIG.timing.ballsPerRound} balls
        </p>
        <nav className="views" aria-label="View">
          <button aria-pressed={route.view === 'play'} onClick={() => goTo({ view: 'play' })}>
            Play
          </button>
          <button aria-pressed={route.view === 'verify'} onClick={() => goTo({ view: 'verify', round: null })}>
            Verify
          </button>
        </nav>
      </header>

      <div className="layout">
        <div className="main-col">
          <div className="lantern-slot" hidden={!lanternShown}>
            <LanternFalls active={lanternShown} watch={lanternWatch} onRoundEnd={lanternRoundEnded} />
          </div>
          {((route.view === 'verify' && lanternWatch === null) || status !== 'idle') && (
            <figure className="board">
              <PachinkoCanvas config={CONFIG} result={result} tick={tick} payTable={null} />
              <figcaption>
                <strong>{state.roundId === null ? 'The board' : `Round #${state.roundId}`}</strong> · simulated in your
                browser from the round's seed. On-chain seeds come from Sui randomness, so nobody can pick them, and the
                operator must report exactly what the board shows.
              </figcaption>
            </figure>
          )}
        </div>

        <aside className="side">
          <div className="side" hidden={route.view !== 'play'}>
            <AuthPanel state={authState} {...authActions} />
            <OnchainPanel onSeed={playOnchain} onClaim={reportClaim} />
          </div>
          {route.view === 'verify' &&
            (verify ? (
              <VerifyPanel
                deployment={verify.deployment}
                client={verify.client}
                initialRound={route.round}
                onRoundChange={(round) => showRoute({ view: 'verify', round })}
                watchOnBoard={watchRound}
                onClaim={reportClaim}
                boardBusy={status === 'simulating' || status === 'playing'}
              />
            ) : (
              <section className="verify-panel off">{!ONCHAIN.enabled && ONCHAIN.reason}</section>
            ))}
          <ResultPanel
            config={CONFIG}
            status={status}
            tally={tally}
            seedHex={state.seedHex}
            roundId={state.roundId}
            resultHash={status === 'done' ? (result?.resultHash ?? null) : null}
            operatorOutcomes={status === 'done' ? claim : null}
            error={state.error}
          />
          <details className="replay-any">
            <summary>Advanced: replay any seed</summary>
            <ReplayAnySeed onWatch={(seedHex, roundId, version) => void watchRound(seedHex, roundId, version)} disabled={isBusy} />
            <PhysicsSelfTest />
          </details>
        </aside>
      </div>
    </main>
  )
}

export default App
