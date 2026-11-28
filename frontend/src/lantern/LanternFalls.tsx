/**
 * The Play tab's machine: the 3D Lantern Falls view (three.js, loaded lazily), the panel and the
 * banners, all driven by `useLanternFalls`. Stays mounted while the Verify tab is open (credits are
 * kept) but pauses when `active` is false.
 */
import { lazy, Suspense } from 'react'
import { LanternBanner, LanternHud } from './LanternHud'
import { useLanternFalls } from './useLanternFalls'

const LanternFallsView = lazy(() => import('./LanternFallsView'))

export function LanternFalls({ active }: { readonly active: boolean }) {
  const game = useLanternFalls(active)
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
