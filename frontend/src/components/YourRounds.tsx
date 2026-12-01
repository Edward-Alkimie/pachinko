/**
 * 履歴 "your rounds" on the Verify view (sakura-pachinko's history card): the connected wallet's
 * rounds from the deployment's on-chain activity (useActivity), newest first, with what each did
 * to the wallet. Clicking one verifies it.
 */
import type { ClientWithCoreApi } from '@mysten/sui/client'
import { useActivity } from '../hooks/useActivity'
import type { RoundActivity } from '../onchain/activity'
import './YourRounds.css'

interface Props {
  /** Connected wallet, or null. */
  readonly account: string | null
  readonly rounds: readonly RoundActivity[]
  readonly error: string | null
  /** The round open on the Verify scroll. */
  readonly current: bigint | null
  readonly onSelect: (roundId: bigint) => void
}

/** `+0.005` / `−0.01` SUI. */
function signed(mist: bigint): string {
  const sui = Number(mist < 0n ? -mist : mist) / 1e9
  return `${mist < 0n ? '−' : '+'}${sui}`
}

function when(ms: number | null): string {
  return ms === null ? '' : new Date(ms).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' })
}

export function YourRounds({ account, rounds, error, current, onSelect }: Props) {
  const mine = account
    ? rounds.filter((r) => r.player === account).sort((a, b) => (a.roundId < b.roundId ? 1 : -1))
    : []
  return (
    <section className="history" aria-label="Your rounds history">
      <span className="hist-rod" aria-hidden="true" />
      <h2>
        <span lang="ja">履歴</span> <small>your rounds</small>
      </h2>
      {!account && <p className="hist-empty">Connect a wallet on the Play view to see your rounds here.</p>}
      {account && error && <p className="hist-empty">Could not read your rounds from the chain: {error}</p>}
      {account && !error && mine.length === 0 && (
        <p className="hist-empty">No rounds from this wallet yet. Pull 打つ on the Play view, then check it here.</p>
      )}
      {mine.length > 0 && (
        <ol className="hist-list" aria-label="Your rounds">
          {mine.map((r) => {
            const net = r.playerNet?.netMist ?? null
            return (
              <li key={r.round}>
                <button
                  type="button"
                  className="hist-item"
                  aria-current={r.roundId === current ? 'true' : undefined}
                  onClick={() => onSelect(r.roundId)}
                >
                  <span className="hist-id">#{r.roundId.toString()}</span>
                  <span className="hist-when">{when(r.startedMs)}</span>
                  <span className={net === null ? 'hist-net' : `hist-net ${net < 0n ? 'down' : 'up'}`}>
                    {net === null ? '…' : `${signed(net)} SUI`}
                  </span>
                  <span className="hist-seed">{r.status}</span>
                </button>
              </li>
            )
          })}
        </ol>
      )}
    </section>
  )
}

/** YourRounds fed by the live on-chain activity (polled while the Verify view is open). */
export function YourRoundsLive(props: Omit<Props, 'rounds' | 'error'> & { client: ClientWithCoreApi; packageId: string }) {
  const { client, packageId, ...rest } = props
  const { state, rounds } = useActivity(client, packageId)
  return <YourRounds {...rest} rounds={rounds} error={state.error} />
}
