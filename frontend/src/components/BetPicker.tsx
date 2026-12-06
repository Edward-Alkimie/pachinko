/**
 * The bet, inside the ball tray: preset chips (0.01 / 0.05 / 0.1 SUI) and a custom amount.
 * A bet the house can't cover (onchain/bet.ts) is rejected: marked red, a short reason, and 打つ stays off.
 */
import { useId, useState } from 'react'
import { BET_PRESETS_MIST, betProblem, formatBetSui, parseSui } from '../onchain/bet'
import './BetPicker.css'

interface Props {
  /** The chosen bet in MIST, or null while the custom amount isn't a number. */
  readonly bet: bigint | null
  readonly onBet: (bet: bigint | null) => void
  /** Largest bet allowed (null = no limit). */
  readonly max: bigint | null
  /** The limit hasn't been read yet. */
  readonly loading: boolean
  /** A round is in flight: the bet can't change. */
  readonly disabled: boolean
}

export function BetPicker({ bet, onBet, max, loading, disabled }: Props) {
  const inputId = useId()
  const errorId = useId()
  const [custom, setCustom] = useState('')
  const problem = loading ? null : betProblem(bet, max)
  return (
    <div className="bet-picker" role="group" aria-label="Bet">
      <div className="bet-head">
        <span className="bet-lbl" lang="ja">
          賭 BET
        </span>
        <span id={errorId} className="bet-error" role="status">
          {problem}
        </span>
      </div>
      <div className="bet-row">
        {BET_PRESETS_MIST.map((p) => {
          const picked = custom === '' && bet === p
          return (
            <button
              key={String(p)}
              type="button"
              className="bet-chip"
              aria-pressed={picked}
              aria-invalid={picked && problem !== null}
              aria-describedby={picked && problem ? errorId : undefined}
              disabled={disabled}
              onClick={() => {
                setCustom('')
                onBet(p)
              }}
            >
              {formatBetSui(p)}
            </button>
          )
        })}
        <label className="visually-hidden" htmlFor={inputId}>
          Custom bet in SUI
        </label>
        <input
          id={inputId}
          className="bet-custom"
          inputMode="decimal"
          placeholder="other"
          value={custom}
          disabled={disabled}
          aria-invalid={custom !== '' && problem !== null}
          aria-describedby={custom !== '' && problem ? errorId : undefined}
          onChange={(e) => {
            setCustom(e.target.value)
            onBet(e.target.value === '' ? BET_PRESETS_MIST[0] : parseSui(e.target.value))
          }}
        />
      </div>
    </div>
  )
}
