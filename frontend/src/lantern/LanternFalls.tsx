/**
 * The Play tab's machine: the 3D Lantern Falls view (three.js, loaded lazily), the panel and the
 * banners, all driven by `useLanternFalls`. Stays mounted while the Verify tab is open (credits are
 * kept) but pauses when `active` is false.
 *
 * `watch` plays a given round (a v2 round from Verify, or "replay any seed"): each new `key` starts
 * it; `onRoundEnd` reports how each watched round ended (its hash, or null if it was left), with the
 * request's key as `tag`.
 */
import { lazy, Suspense, useEffect } from 'react'
import { LanternBanner, LanternHud } from './LanternHud'
import { useLanternFalls, type RoundEnd } from './useLanternFalls'

const LanternFallsView = lazy(() => import('./LanternFallsView'))

export interface WatchRequest {
  readonly seedHex: string
  readonly roundId: bigint
  /** A new key replays even the same round again. */
  readonly key: number
}

interface Props {
  readonly active: boolean
  readonly watch?: WatchRequest | null
  readonly onRoundEnd?: (end: RoundEnd) => void
}

export function LanternFalls({ active, watch = null, onRoundEnd }: Props) {
  const game = useLanternFalls(active, { onRoundEnd })
  const { ready, actions } = game
  const watchKey = watch?.key
  useEffect(() => {
    if (ready && watch) actions.watchSeed(watch.seedHex, watch.roundId, watch.key)
    // Only a new request (key) starts a round, not a re-render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, watchKey])

  return (
    <section className="lantern" aria-label="Lantern Falls machine and controls">
      <div className="lantern-stage">
        {game.ready ? (
          <Suspense fallback={<p className="lantern-loading">Loading the machine…</p>}>
            <LanternFallsView read={game.read} />
          </Suspense>
        ) : (
          <p className="lantern-loading">{game.error ? `Physics failed to load: ${game.error}` : 'Loading physics…'}</p>
        )}
        <LanternBanner banner={game.banner} />
      </div>
      {game.ready && <LanternHud game={game} />}
    </section>
  )
}
