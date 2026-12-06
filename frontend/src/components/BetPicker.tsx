/**
 * The bet, next to the 打つ handle: preset chips (0.01 / 0.05 / 0.1 SUI) and a custom amount.
 * Chips above the limit are disabled; the limit is what the house treasury can cover (onchain/bet.ts).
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
  const [custom, setCustom] = useState('')
  const problem = loading ? null : betProblem(bet, max)
  return (
    <div className="bet-picker" role="group" aria-label="Bet">
      <div className="bet-row">
        <span className="bet-lbl" lang="ja">
          賭 BET
        </span>
        {BET_PRESETS_MIST.map((p) => (
          <button
            key={String(p)}
            type="button"
            className="bet-chip"
            aria-pressed={custom === '' && bet === p}
            disabled={disabled || (max !== null && p > max)}
            onClick={() => {
              setCustom('')
              onBet(p)
            }}
          >
            {formatBetSui(p)}
          </button>
        ))}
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
          onChange={(e) => {
            setCustom(e.target.value)
            onBet(e.target.value === '' ? BET_PRESETS_MIST[0] : parseSui(e.target.value))
          }}
        />
      </div>
      <p className={problem ? 'bet-note off' : 'bet-note'} aria-live="polite">
        {problem ??
          (loading ? 'Reading the house limit…' : max !== null ? `Max ${formatBetSui(max)} SUI (what the house can cover)` : 'SUI')}
      </p>
    </div>
  )
}
