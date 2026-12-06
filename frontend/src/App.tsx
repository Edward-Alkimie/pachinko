/**
 * Main page: on-chain play, the Verify view (with the Replay form), the animated board, and the result panel.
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
 * OnchainPanel plays a round on Sui testnet: the wallet bets, and once the seed is
 * on-chain it is played here with useRound.start, whose result hash the panel compares with
 * the submitted one (and offers a challenge on a mismatch).
 *
 * Two views share the board: Play (above) and Verify: VerifyPanel checks any round from the chain
 * (`#verify/<round>` links to it), and the Replay form re-runs any seed, on-chain or not. Both views
 * stay mounted, so switching never stops an on-chain round being followed.
 *
 * Activity (`#activity`) lists every round on the deployment from the chain (ActivityPanel), full width;
 * the board is hidden there but stays mounted, and each round links to the Verify view.
 *
 * Look: the Sakura cabinet (sakura-pachinko/ prototype). A 1920×1080 stage scaled to the window
 * (useStageScale) with the view's panels on the left, the cabinet (topper with the win display, red
 * body with lanterns, the board) in the middle and the round result on the right. Narrow windows get
 * the same blocks stacked in one column.
 */
import { useCallback, useMemo, useState } from 'react'
import { DEFAULT_CONFIG } from '@pachinko/physics'
import { ActivityPanel } from './components/ActivityPanel'
import { AuthPanel } from './components/AuthPanel'
import { BetPicker } from './components/BetPicker'
import { Banzuke, BanzukeLive } from './components/Banzuke'
import { OmikujiCard } from './components/OmikujiCard'
import { OnchainPanel } from './components/OnchainPanel'
import { BallTray, LaunchHandle } from './components/PlayControls'
import { ReplayBar } from './components/ReplayBar'
import { WalletPanel } from './components/WalletPanel'
import { YourRoundsLive } from './components/YourRounds'
import { ResultPanel } from './components/ResultPanel'
import { SeedInput } from './components/SeedInput'
import { VerifyPanel } from './components/VerifyPanel'
import { formatSui, liveScore } from './game/effects'
import { PachinkoCanvas } from './game/PachinkoCanvas'
import { activeFor, payTableFor } from './game/payTable'
import { ballsLaunched, tallyAt } from './game/playback'
import { useAuth } from './hooks/useAuth'
import { BET_MIST } from './hooks/useOnchainRound'
import { useRound, type RoundStatus } from './hooks/useRound'
import { usePlayRound } from './hooks/usePlayRound'
import { useStageScale } from './hooks/useStageScale'
import { formatBetSui } from './onchain/bet'
import { ONCHAIN } from './onchain/deployment'
import { getDAppKit } from './onchain/dappKit'
import { parseRoute, routeHash, type Route } from './onchain/verify'
import './App.css'

const CONFIG = DEFAULT_CONFIG
/** The deployment's House multipliers, shown on the board's pockets (the win display uses them with the round's bet). */
const MULTIPLIERS = ONCHAIN.enabled ? ONCHAIN.deployment.house.multipliersBps : undefined

const claimKey = (seedHex: string, roundId: bigint) => `${seedHex}:${roundId}`

/** The status lamp above the cabinet. */
const LAMP: Readonly<Record<RoundStatus, string>> = {
  idle: '準備 READY',
  simulating: '計算 SIMULATING',
  playing: '落下 DROPPING',
  done: '完了 DONE',
  error: '故障 ERROR',
}

const TABS = [
  { view: 'play', kanji: '遊ぶ', label: 'PLAY' },
  { view: 'verify', kanji: '検証', label: 'VERIFY' },
  { view: 'activity', kanji: '活動', label: 'ACTIVITY' },
] as const

function routeFor(view: Route['view']): Route {
  return view === 'verify' ? { view, round: null } : { view }
}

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
  const { state, start, controls: replay } = useRound(CONFIG)
  const { result, tick, status } = state
  // The round's 3 paying pockets, drawn from the same seed as the launches (docs/SPEC.md §8).
  const active = useMemo(() => activeFor(CONFIG, state.seedHex, state.roundId), [state.seedHex, state.roundId])
  const isBusy = status === 'simulating'
  const playSeed = useCallback((seedHex: string, roundId: bigint) => void start(seedHex, roundId), [start])
  // On-chain and Verify rounds also need the replay's hash, to compare with the chain. It arrives
  // when playback ends, so the match / mismatch never shows before the balls have landed.
  const playReplay = useCallback(
    async (seedHex: string, roundId: bigint) => (await start(seedHex, roundId))?.resultHash ?? null,
    [start],
  )
  // The on-chain round, shared by the 打つ handle, the omikuji wallet card and OnchainPanel.
  const play = usePlayRound(playReplay, reportClaim)
  // Links the connected wallet to the signed-in account: the wallet signs Django's one-time message.
  const { linkWallet } = authActions
  const linkConnectedWallet = useCallback(() => {
    if (!play?.account) return
    const sign = async (message: string) =>
      (await play.dAppKit.signPersonalMessage({ message: new TextEncoder().encode(message) })).signature
    void linkWallet(play.account, sign)
  }, [play, linkWallet])
  // The bet the board's win display uses: the on-chain round's own bet (else the picked one, else the default).
  const betMist = play?.roundBetMist ?? BET_MIST
  const PAY_TABLE = useMemo(() => payTableFor(CONFIG, MULTIPLIERS, betMist), [betMist])
  const handleReason = !ONCHAIN.enabled
    ? ONCHAIN.reason
    : play && !play.account
      ? 'Connect a wallet to play.'
      : null

  const claim = state.seedHex && state.roundId !== null ? (claims[claimKey(state.seedHex, state.roundId)] ?? null) : null
  const tally = result
    ? tallyAt(result.outcomes, result.landedAtTick, tick, CONFIG.pockets.length)
    : { perPocket: CONFIG.pockets.map(() => 0), landed: 0 }
  // The topper's win display: what the landed balls in active pockets pay so far, from the House's pay table.
  const winMist = result ? liveScore(result.outcomes, result.landedAtTick, tick, PAY_TABLE, active).winMist : 0n
  const win = PAY_TABLE && winMist !== null ? formatSui(winMist) : '—'
  const ballsTotal = CONFIG.timing.ballsPerRound
  const trayLeft = result ? ballsTotal - ballsLaunched(tick, CONFIG.timing) : ballsTotal

  const layout = useStageScale()
  const onActivity = route.view === 'activity'

  return (
    <div className={`viewport ${layout.mode === 'stage' ? 'scaled' : 'stacked'}`}>
      <main
        className="stage"
        data-view={route.view}
        style={layout.mode === 'stage' ? { transform: `translate(-50%, -50%) scale(${layout.scale})` } : undefined}
      >
        <header className="title">
          <div className="kana" lang="ja">
            パチンコ 桜
          </div>
          <p className="ver">
            {CONFIG.version} · {CONFIG.timing.ballsPerRound} balls · {CONFIG.pockets.length} pockets
          </p>
          <nav className="tabs" aria-label="View">
            {TABS.map((tab) => (
              <button
                key={tab.view}
                type="button"
                className="tab"
                aria-pressed={route.view === tab.view}
                onClick={() => goTo(routeFor(tab.view))}
              >
                <span lang="ja">{tab.kanji}</span> {tab.label}
              </button>
            ))}
          </nav>
        </header>

        {/* Only the state is announced; the ball counter changes every frame. */}
        <div className="lamp">
          <span>ROUND {state.roundId === null ? '–' : `#${state.roundId}`}</span>
          <span className="lamp-mid" role="status">
            {LAMP[status]}
          </span>
          <span className="lamp-ok">
            {tally.landed}/{CONFIG.timing.ballsPerRound}
          </span>
        </div>

        {onActivity && (
          <div className="col wide">
            {verify ? (
              <ActivityPanel
                deployment={verify.deployment}
                client={verify.client}
                onVerify={(round) => goTo({ view: 'verify', round })}
              />
            ) : (
              <section className="activity-panel off">{!ONCHAIN.enabled && ONCHAIN.reason}</section>
            )}
          </div>
        )}

        <section className="cabinet" aria-label="Pachinko machine" hidden={onActivity}>
          <div className="topper">
            <h1>
              <span className="sakura" lang="ja">
                桜
              </span>
              <span className="pp">PROJECT PACHINKO</span>
            </h1>
            <div className="win">
              <div className="lbl">勝 WIN</div>
              <div className="num">{win}</div>
              <div className="unit">SUI</div>
            </div>
          </div>
          <div className="cabinet-body">
            <span className="lantern l" aria-hidden="true" />
            <span className="lantern r" aria-hidden="true" />
            <figure className="board">
              <PachinkoCanvas config={CONFIG} result={result} tick={tick} payTable={PAY_TABLE} active={active} />
              <figcaption>
                <strong>{state.roundId === null ? 'The board' : `Round #${state.roundId}`}</strong> · simulated in
                your browser from the round's seed. Seeds come from Sui randomness; the operator must report exactly
                what the board shows.{' '}
                {active
                  ? `This round pays only pockets ${active.map((p) => `#${p}`).join(', ')} (gold), drawn from the same seed.`
                  : 'Each round, 3 pockets drawn from its seed pay; the rest pay nothing.'}
              </figcaption>
            </figure>
          </div>
          <div className="controls" hidden={route.view !== 'play'}>
            <BallTray left={trayLeft} total={ballsTotal}>
              {play && (
                <BetPicker
                  bet={play.bet}
                  onBet={play.setBet}
                  max={play.betLimit.max}
                  loading={play.betLimit.loading}
                  disabled={play.busy}
                />
              )}
            </BallTray>
            <LaunchHandle
              onPlay={() => play?.playBet()}
              betLabel={`${formatBetSui(betMist)} SUI`}
              disabled={!play || !play.account || play.busy || play.bet === null || play.betProblem !== null}
              busy={play?.busy ?? false}
              keyboard={route.view === 'play'}
              reason={handleReason}
            />
          </div>
          <div className="controls" hidden={route.view !== 'verify'}>
            <ReplayBar
              controls={replay}
              tick={tick}
              endTick={result?.endTick ?? null}
              tickHz={CONFIG.timing.tickHz}
              paused={state.paused}
              speed={state.speed}
            />
          </div>
        </section>

        <aside className="col left" hidden={onActivity}>
          <div className="col-stack" hidden={route.view !== 'play'}>
            <AuthPanel
              state={authState}
              {...authActions}
              connectedWallet={play?.account ?? null}
              onLinkWallet={play ? linkConnectedWallet : undefined}
            />
            {route.view === 'play' &&
              (verify && authState.status === 'authenticated' ? (
                <BanzukeLive
                  client={verify.client}
                  packageId={verify.deployment.packageId}
                  me={play?.account ?? null}
                  signedIn
                  linksVersion={authState.user?.wallet ?? ''}
                />
              ) : (
                <Banzuke signedIn={authState.status === 'authenticated'} ranking={null} by="net" onBy={() => {}} error={null} />
              ))}
            <OmikujiCard
              wallet={play ? <WalletPanel dAppKit={play.dAppKit} /> : null}
              betMist={betMist}
              settlement={play?.settlement ?? null}
            />
          </div>
          {route.view === 'verify' && verify && (
            <YourRoundsLive
              client={verify.client}
              packageId={verify.deployment.packageId}
              account={play?.account ?? null}
              current={route.round}
              onSelect={(round) => goTo({ view: 'verify', round })}
            />
          )}
        </aside>

        <aside className="col right" hidden={onActivity}>
          {route.view === 'verify' && verify ? (
            <VerifyPanel
              deployment={verify.deployment}
              client={verify.client}
              initialRound={route.round}
              onRoundChange={(round) => goTo({ view: 'verify', round })}
              playOnBoard={playReplay}
              onClaim={reportClaim}
              boardBusy={status === 'simulating' || status === 'playing'}
              board={{ seedHex: state.seedHex, roundId: state.roundId, perPocket: tally.perPocket, active }}
            />
          ) : (
            <>
              {route.view === 'verify' && (
                <section className="verify-panel off">{!ONCHAIN.enabled && ONCHAIN.reason}</section>
              )}
              {route.view === 'play' && <OnchainPanel round={play} />}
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
              {route.view === 'verify' && (
                <details className="replay-any">
                  <summary>Advanced: replay any seed</summary>
                  <SeedInput onReplay={playSeed} disabled={isBusy} />
                </details>
              )}
            </>
          )}
        </aside>
      </main>
    </div>
  )
}

export default App
