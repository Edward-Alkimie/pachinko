/**
 * 番付 global ranking on the Play view (sakura-pachinko's banzuke, docs/plans/leaderboard.md): the top
 * players by net SUI or rounds, with sumo rank titles and your own row pinned. The numbers come from the
 * chain (useActivity → rankPlayers); Django's linked wallets only add the names.
 */
import { useEffect, useMemo, useState } from 'react'
import type { ClientWithCoreApi } from '@mysten/sui/client'
import { rankPlayers, type RankBy, type Ranking, type RankRow } from '../game/ranking'
import { useActivity } from '../hooks/useActivity'
import { fetchWalletLinks, type WalletLink } from '../services/auth'
import './Banzuke.css'

const TOP = 10

interface Props {
  readonly signedIn: boolean
  /** null while the chain is being read. */
  readonly ranking: Ranking | null
  readonly by: RankBy
  readonly onBy: (by: RankBy) => void
  readonly error: string | null
}

/** `+0.02` / `−0.005` SUI. */
function signed(mist: bigint): string {
  if (mist === 0n) return '0'
  const sui = Number(mist < 0n ? -mist : mist) / 1e9
  return `${mist < 0n ? '−' : '+'}${sui}`
}

function Row({ row, by }: { row: RankRow; by: RankBy }) {
  return (
    <li className={['bz-row', row.rank <= 3 ? 'top' : '', row.isYou ? 'you' : ''].join(' ').trim()}>
      <span className="bz-title" lang="ja">
        {row.title}
      </span>
      <span className="bz-rank">{row.rank}</span>
      <span className="bz-name" title={row.address}>
        {row.name}
        {row.isYou && <em>you</em>}
      </span>
      <span className="bz-val">
        {by === 'net' ? (
          <>
            {signed(row.netMist)} <small>SUI</small>
          </>
        ) : (
          <>
            {row.rounds} <small>rounds</small>
          </>
        )}
      </span>
    </li>
  )
}

export function Banzuke({ signedIn, ranking, by, onBy, error }: Props) {
  return (
    <section className="banzuke" aria-label="Global ranking">
      <div className="bz-head">
        <h2>
          <span lang="ja">番付</span> <small>global ranking</small>
        </h2>
        {signedIn && (
          <div className="bz-tabs" role="group" aria-label="Rank by">
            <button type="button" aria-pressed={by === 'net'} onClick={() => onBy('net')}>
              net SUI
            </button>
            <button type="button" aria-pressed={by === 'rounds'} onClick={() => onBy('rounds')}>
              rounds
            </button>
          </div>
        )}
      </div>
      {!signedIn && <p className="bz-note">Sign in to see the 番付 ranking and your place on it.</p>}
      {signedIn && error && <p className="bz-err">Could not read the chain: {error}</p>}
      {signedIn && !error && ranking === null && <p className="bz-note">Reading the chain…</p>}
      {signedIn && ranking && (
        <>
          {ranking.top.length === 0 ? (
            <p className="bz-note">No rounds played yet. Pull 打つ to be the first 横綱.</p>
          ) : (
            <ol className="bz-list" aria-label="Ranking">
              {ranking.top.map((row) => (
                <Row key={row.address} row={row} by={by} />
              ))}
            </ol>
          )}
          {ranking.you && (
            <>
              <div className="bz-gap" aria-hidden="true">
                ⋮
              </div>
              <ol className="bz-list bz-you" aria-label="Your place">
                <Row row={ranking.you} by={by} />
              </ol>
            </>
          )}
          <p className="bz-foot">
            {ranking.total} players · from the chain · names from linked wallets
          </p>
        </>
      )}
    </section>
  )
}

/** Banzuke fed by the live on-chain activity and the linked wallets (refetched when `linksVersion` changes). */
export function BanzukeLive({
  client,
  packageId,
  me,
  signedIn,
  linksVersion,
}: {
  client: ClientWithCoreApi
  packageId: string
  /** The connected wallet, to pin your row. */
  me: string | null
  signedIn: boolean
  /** Changes when this account links or unlinks a wallet. */
  linksVersion: string
}) {
  const { state, rounds } = useActivity(client, packageId)
  const [links, setLinks] = useState<readonly WalletLink[]>([])
  const [by, setBy] = useState<RankBy>('net')
  useEffect(() => {
    let live = true
    fetchWalletLinks()
      .then((l) => live && setLinks(l))
      .catch(() => live && setLinks([])) // names are optional: rank by address without them
    return () => {
      live = false
    }
  }, [linksVersion])
  const ranking = useMemo(
    () => (state.loading && rounds.length === 0 ? null : rankPlayers(rounds, links, by, TOP, me)),
    [state.loading, rounds, links, by, me],
  )
  return <Banzuke signedIn={signedIn} ranking={ranking} by={by} onBy={setBy} error={state.error} />
}
