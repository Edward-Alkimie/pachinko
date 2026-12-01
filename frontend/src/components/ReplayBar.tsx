/**
 * Replay controls in the cabinet tray (Verify view, like sakura-pachinko's replay bar):
 * play / pause, restart, 1× / 4× / 16×, and a slider to seek to any moment of the round.
 * Seeking is instant: the round is fully simulated before it plays (see useRound).
 */
import type { ReplayControls, ReplaySpeed } from '../hooks/useRound'
import './ReplayBar.css'

const SPEEDS: readonly ReplaySpeed[] = [1, 4, 16]

interface Props {
  readonly controls: ReplayControls
  readonly tick: number
  /** Last tick of the round on the board, or null when there is none. */
  readonly endTick: number | null
  readonly tickHz: number
  readonly paused: boolean
  readonly speed: ReplaySpeed
}

const seconds = (tick: number, hz: number) => `${(tick / hz).toFixed(1)}s`

export function ReplayBar({ controls, tick, endTick, tickHz, paused, speed }: Props) {
  const empty = endTick === null
  const end = endTick ?? 0
  const playing = !empty && !paused && tick < end
  return (
    <div className="tray replay" role="group" aria-label="Replay" data-empty={empty || undefined}>
      <button
        type="button"
        className="rp-btn"
        aria-label={playing ? 'Pause replay' : 'Play replay'}
        disabled={empty}
        onClick={() => (playing ? controls.pause() : controls.resume())}
      >
        {playing ? '❚❚' : '▶'}
      </button>
      <button type="button" className="rp-btn" aria-label="Restart replay" disabled={empty} onClick={controls.restart}>
        ⟲
      </button>
      <div className="rp-speeds" role="group" aria-label="Replay speed">
        {SPEEDS.map((s) => (
          <button key={s} type="button" aria-pressed={speed === s} disabled={empty} onClick={() => controls.setSpeed(s)}>
            {s}×
          </button>
        ))}
      </div>
      <input
        type="range"
        className="rp-seek"
        aria-label="Replay position"
        min={0}
        max={end}
        step={1}
        value={Math.min(tick, end)}
        disabled={empty}
        onChange={(e) => controls.seek(Number(e.target.value))}
      />
      <span className="rp-tick">
        {seconds(empty ? 0 : tick, tickHz)} / {seconds(end, tickHz)}
      </span>
    </div>
  )
}
