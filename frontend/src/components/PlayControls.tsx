/**
 * The Sakura cabinet's play controls under the board: the ball tray (balls not yet launched) and the
 * 打つ launch handle, which plays an on-chain round on click or Space.
 */
import { useEffect, useId, useRef, type ReactNode } from 'react'
import './PlayControls.css'

/** Elements where Space already means something (typing, pressing that control). */
const OWNS_SPACE = 'input, textarea, select, button, a[href], [contenteditable=""], [contenteditable="true"], [role="button"]'

interface LaunchHandleProps {
  readonly onPlay: () => void
  /** The bet, e.g. `0.01 SUI`. */
  readonly betLabel: string
  readonly disabled: boolean
  /** A round is in flight (the handle stays turned). */
  readonly busy: boolean
  /** Listen for Space (only on the Play view). */
  readonly keyboard: boolean
  /** Why the handle is disabled, shown under it. */
  readonly reason?: string | null
}

export function LaunchHandle({ onPlay, betLabel, disabled, busy, keyboard, reason = null }: LaunchHandleProps) {
  const hintId = useId()
  // The latest onPlay for the key listener, so the listener is only re-added when (keyboard, disabled) change.
  const play = useRef(onPlay)
  useEffect(() => {
    play.current = onPlay
  }, [onPlay])

  useEffect(() => {
    if (!keyboard || disabled) return
    const onKey = (event: KeyboardEvent) => {
      if (event.code !== 'Space' && event.key !== ' ') return
      if (event.repeat) return
      if (event.target instanceof Element && event.target.closest(OWNS_SPACE)) return
      event.preventDefault()
      play.current()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [keyboard, disabled])

  return (
    <div className="launch">
      <button
        type="button"
        className="handle"
        onClick={onPlay}
        disabled={disabled}
        aria-busy={busy}
        aria-describedby={hintId}
      >
        <span className="uchi" lang="ja">
          打つ
        </span>
        <span className="bet">{betLabel}</span>
      </button>
      <p id={hintId} className={reason ? 'handle-hint off' : 'handle-hint'}>
        {reason ?? (keyboard ? '← PLAY · SPACE' : '← PLAY')}
      </p>
    </div>
  )
}

const TRAY_ICONS = 4

/**
 * The tray: balls still waiting to be launched this round. `children` (the bet picker on the Play view)
 * take the place of the ball icons; the count stays on the right.
 */
export function BallTray({
  left,
  total,
  children,
}: {
  readonly left: number
  readonly total: number
  readonly children?: ReactNode
}) {
  const lit = total > 0 ? Math.ceil((left / total) * TRAY_ICONS) : 0
  return (
    <div className="tray" role="group" aria-label="Ball tray">
      {children ??
        Array.from({ length: TRAY_ICONS }, (_, i) => (
          <span key={i} className={i < lit ? 'tray-ball' : 'tray-ball empty'} aria-hidden="true" />
        ))}
      <div className="tray-count">
        <div className="lbl" lang="ja">
          玉 BALLS
        </div>
        <div className="num">
          {left}/{total}
        </div>
      </div>
    </div>
  )
}
