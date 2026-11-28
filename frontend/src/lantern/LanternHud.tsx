/**
 * The Lantern Falls panel over the 3D machine, like the Godot game's (main.gd build_ui / refresh_ui):
 * credits, bet, jackpot, tower lanterns, calm / storm, the storm's rune row, what just happened and
 * where marbles land. In "Watch a round" it shows the seeded round instead. Buttons mirror the keys
 * so mouse and touch players can play too.
 */
import { useState } from 'react'
import type { PatternName } from '@pachinko/physics'
import type { ArcadeState } from './arcade'
import type { LanternGame, RoundWatch, ShownBanner } from './useLanternFalls'

const POCKET_NAMES = ['1', '3', '5', 'HOARD', '5', '3', '1']
const HOARD = 3
const PATTERN_TITLES: Record<PatternName, string> = {
  twinDragons: 'Twin Dragons',
  mirror: 'Mirror',
  staircase: 'Staircase',
  wings: 'Dragon Wings',
  fullMoon: 'Full Moon',
  jackpot: 'Grand Lantern Jackpot',
}

const dots = (lit: number, of: number) => Array.from({ length: of }, (_, i) => (i < lit ? '●' : '○')).join(' ')

export interface LanternHudProps {
  readonly game: Pick<LanternGame, 'mode' | 'arcade' | 'round' | 'speed' | 'actions'>
}

function ArcadePanel({ a, actions }: { a: ArcadeState; actions: LanternGame['actions'] }) {
  const pct = (n: number) => Math.round((100 * n) / Math.max(1, a.totalLanded))
  return (
    <>
      <p className="hud-credits">Credits: {a.credits}</p>
      <p className="hud-dim">
        Bet: {a.bet} per marble · marbles in play: {a.inPlay}
      </p>
      <p className="hud-jackpot">GRAND LANTERN JACKPOT: {a.jackpot}</p>
      <p className="hud-lanterns">Tower lanterns: {dots(a.lanterns, a.lanternsForStorm)}</p>
      <p className={a.storm ? 'hud-mode storm' : 'hud-mode'}>
        {a.storm
          ? `⚡ STORM MODE — ${a.stormLeft} marbles left (won ${a.stormTotal})`
          : 'Calm skies — only the HOARD catches. Fill the tower to open every slot'}
      </p>
      {a.storm && (
        <p className="hud-runes" aria-label="Pockets hit this storm">
          {a.litPockets.map((on, i) => (
            <span key={i} className={on ? 'lit' : undefined}>
              {i === HOARD ? '★' : '◆'}
            </span>
          ))}
        </p>
      )}
      <p className="hud-msg">{a.message}</p>
      <p className="hud-dim">{a.last}</p>
      <p className="hud-stats">
        Where marbles land ({a.totalLanded}): {POCKET_NAMES.map((n, i) => `${n} ${pct(a.pocketCounts[i])}%`).join(' · ')}
        {a.testMode && ' [TEST MODE ×4]'}
      </p>
      <div className="hud-buttons">
        <button
          className="hud-launch"
          onPointerDown={() => actions.trigger(true)}
          onPointerUp={() => actions.trigger(false)}
          onPointerLeave={() => actions.trigger(false)}
        >
          Launch
        </button>
        <button onClick={() => actions.bet(-1)} aria-label="Lower bet">
          Bet −
        </button>
        <button onClick={() => actions.bet(+1)} aria-label="Raise bet">
          Bet +
        </button>
        <button onClick={actions.reset}>New game</button>
        <button onClick={actions.toggleTest} aria-pressed={a.testMode}>
          Test mode
        </button>
        <button onClick={actions.clearStats}>Clear stats</button>
      </div>
      <button className="hud-watch" onClick={actions.watchRound}>
        Watch a 100-ball round
      </button>
      <p className="hud-help">Space launch (hold = auto) · ↑/↓ bet · R new game · T test · H clear stats · C camera · drag to orbit</p>
    </>
  )
}

function RoundPanel({ r, speed, actions }: { r: RoundWatch; speed: number; actions: LanternGame['actions'] }) {
  return (
    <>
      <p className="hud-credits">Round #{r.roundId.toString()}</p>
      <p className="hud-dim mono" title={r.seedHex}>
        seed {r.seedHex.slice(0, 16)}…
      </p>
      <p className="hud-dim">
        Launched {r.launched} / {r.balls} · landed {r.landed} · lost {r.lost}
      </p>
      <p className="hud-lanterns">Tower lanterns: {dots(r.storm ? 4 : r.lanterns, 4)}</p>
      <p className={r.storm ? 'hud-mode storm' : 'hud-mode'}>{r.storm ? '⚡ STORM MODE' : 'Calm skies'} · storms so far: {r.storms}</p>
      <p className="hud-jackpot">Won so far: {r.winMultiple.toFixed(2)} × the bet</p>
      {r.patterns.length > 0 && (
        <ul className="hud-patterns">
          {r.patterns.map((p, i) => (
            <li key={`${p.ballId}-${p.pattern}-${i}`}>
              {PATTERN_TITLES[p.pattern]} · ball {p.ballId}
            </li>
          ))}
        </ul>
      )}
      {r.done && r.resultHash && (
        <p className="hud-dim mono" title={r.resultHash}>
          Result hash {r.resultHash.slice(0, 16)}…
        </p>
      )}
      <p className="hud-help">
        Seeded and verifiable: physics v2 ({r.balls} balls); payouts use the provisional on-chain table.
      </p>
      <div className="hud-buttons">
        <button onClick={actions.toggleFast} aria-pressed={speed > 1}>
          {speed > 1 ? 'Speed ×4' : 'Speed ×1'}
        </button>
        <button onClick={actions.watchRound}>New round</button>
        <button onClick={actions.backToArcade}>Back to arcade</button>
      </div>
    </>
  )
}

export function LanternHud({ game }: LanternHudProps) {
  const [minimized, setMinimized] = useState(false)
  const { mode, arcade, round, speed, actions } = game
  const compact =
    mode === 'round' && round
      ? `Round #${round.roundId} · landed ${round.landed}/${round.balls} · ${round.winMultiple.toFixed(2)}× bet`
      : arcade
        ? `${arcade.credits} credits · bet ${arcade.bet} · ${dots(arcade.lanterns, arcade.lanternsForStorm).split(' ').join('')} · jackpot ${arcade.jackpot}${arcade.storm ? ' · ⚡ STORM' : ''}`
        : ''
  return (
    <section className="lantern-hud" aria-label="Lantern Falls">
      <header>
        <h2>Lantern Falls</h2>
        <button onClick={() => setMinimized((m) => !m)} aria-expanded={!minimized} aria-label={minimized ? 'Expand panel' : 'Minimize panel'}>
          {minimized ? '+' : '–'}
        </button>
      </header>
      {minimized ? (
        <p className="hud-dim">{compact}</p>
      ) : mode === 'round' && round ? (
        <RoundPanel r={round} speed={speed} actions={actions} />
      ) : arcade ? (
        <ArcadePanel a={arcade} actions={actions} />
      ) : null}
    </section>
  )
}

export function LanternBanner({ banner }: { banner: ShownBanner | null }) {
  if (!banner) return null
  return (
    <p key={banner.id} className={`lantern-banner ${banner.tone}`} role="status">
      {banner.text}
    </p>
  )
}
