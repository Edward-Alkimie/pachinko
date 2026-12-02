/**
 * Activity view: every round on the deployment, read live from Sui (`useActivity`), newest first.
 * One row per round (number, time, player, bet, status, payout); open a row for each of its
 * transactions with Suiscan links (bond awards and slashed verifiers included), the player's net for
 * the round, and a link to check the round on the Verify view.
 * "Mine" narrows it to rounds the connected wallet took part in, with what they did to its balance.
 */
import { useState } from 'react'
import { useCurrentAccount } from '@mysten/dapp-kit-react'
import type { ClientWithCoreApi } from '@mysten/sui/client'
import {
  TESTNET_EXPLORER_ACCOUNT,
  TESTNET_EXPLORER_OBJECT,
  TESTNET_EXPLORER_TX,
  type Deployment,
} from '@pachinko/chain'
import { formatSui } from '../game/effects'
import { useActivity } from '../hooks/useActivity'
import { involves, timeAgo, walletTotals, type ActivityStatus, type RoundActivity } from '../onchain/activity'
import { getDAppKit } from '../onchain/dappKit'
import './ActivityPanel.css'

interface Props {
  readonly deployment: Deployment
  readonly client: ClientWithCoreApi
  /** Opens the round on the Verify view. */
  readonly onVerify: (roundId: bigint) => void
}

const STATUS_TEXT: Record<ActivityStatus, string> = {
  waitingSeed: 'Waiting for seed',
  seeded: 'Waiting for result',
  submitted: 'Challenge window',
  challenged: 'Challenged',
  paid: 'Paid',
  refunded: 'Refunded',
}

const short = (value: string) => `${value.slice(0, 6)}…${value.slice(-4)}`
const signed = (mist: bigint) => `${mist < 0n ? '−' : '+'}${formatSui(mist < 0n ? -mist : mist)}`

/** A settled challenge replaces "Paid": the payout column already shows it paid. */
function statusText(round: RoundActivity): string {
  if (round.status === 'paid' && round.resolution) {
    return round.resolution.operatorHonest ? 'Challenge failed' : 'Challenge succeeded'
  }
  return STATUS_TEXT[round.status]
}

function statusTitle(round: RoundActivity): string | undefined {
  const r = round.resolution
  if (!r) return undefined
  return `Paid · decided by ${r.byCommittee ? 'the committee' : 'the admin fallback'}`
}

function Address({ value, wallet }: { readonly value: string; readonly wallet: string | null }) {
  return (
    <a className="mono" href={`${TESTNET_EXPLORER_ACCOUNT}/${value}`} target="_blank" rel="noreferrer" title={value}>
      {value === wallet ? 'you' : short(value)}
    </a>
  )
}

function When({ ms, nowMs }: { readonly ms: number | null; readonly nowMs: number | null }) {
  if (ms === null) return <span className="muted">—</span>
  return <time dateTime={new Date(ms).toISOString()} title={new Date(ms).toLocaleString()}>
    {nowMs === null ? new Date(ms).toLocaleString() : timeAgo(ms, nowMs)}
  </time>
}

export function ActivityPanel({ deployment, client, onVerify }: Props) {
  const account = useCurrentAccount({ dAppKit: getDAppKit() })
  const wallet = account?.address ?? null
  const { state, rounds, refresh } = useActivity(client, deployment.packageId)
  const [mineOnly, setMineOnly] = useState(false)
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set())

  const mine = mineOnly && wallet !== null
  const shown = mine ? rounds.filter((r) => involves(r, wallet)) : rounds
  const totals = mine ? walletTotals(shown, wallet) : null
  const toggle = (round: string) =>
    setOpen((s) => {
      const next = new Set(s)
      if (!next.delete(round)) next.add(round)
      return next
    })
  // Relative times are measured from the last read, so they stay put between polls.
  const nowMs = state.updatedMs

  return (
    <section className="activity-panel">
      <header>
        <div>
          <h2>
            <span lang="ja">活動</span> · on-chain activity
          </h2>
          <p className="hint">
            Live from Sui testnet · amounts in SUI ·{' '}
            <a href={`${TESTNET_EXPLORER_OBJECT}/${deployment.packageId}`} target="_blank" rel="noreferrer">
              Package
            </a>{' '}
            ·{' '}
            <a href={`${TESTNET_EXPLORER_OBJECT}/${deployment.houseId}`} target="_blank" rel="noreferrer">
              House
            </a>
          </p>
        </div>
        <div className="controls">
          <div className="filter" role="group" aria-label="Rounds shown">
            <button aria-pressed={!mine} onClick={() => setMineOnly(false)}>
              All rounds
            </button>
            <button
              aria-pressed={mine}
              disabled={wallet === null}
              title={wallet === null ? 'Connect a wallet on the Play view to see your rounds' : undefined}
              onClick={() => setMineOnly(true)}
            >
              Mine
            </button>
          </div>
          <button className="link" onClick={() => void refresh()}>
            Refresh
          </button>
        </div>
      </header>

      {state.error && <p className="error">Couldn't read the chain: {state.error}</p>}

      {totals && wallet && (
        <dl className="totals">
          <div>
            <dt>Played</dt>
            <dd>{totals.played}</dd>
          </div>
          <div>
            <dt>Spent</dt>
            <dd>{formatSui(totals.spentMist)}</dd>
          </div>
          <div>
            <dt>Received</dt>
            <dd>{formatSui(totals.receivedMist)}</dd>
          </div>
          <div>
            <dt title="Gas not included">Net</dt>
            <dd className={totals.netMist < 0n ? 'loss' : 'gain'}>{signed(totals.netMist)}</dd>
          </div>
          <div>
            <dt>Wallet</dt>
            <dd>
              <a href={`${TESTNET_EXPLORER_ACCOUNT}/${wallet}`} target="_blank" rel="noreferrer">
                Suiscan ↗
              </a>
            </dd>
          </div>
        </dl>
      )}

      {state.loading ? (
        <p className="hint">Reading the chain…</p>
      ) : shown.length === 0 ? (
        <p className="hint">{mine ? 'No rounds for this wallet yet.' : 'No rounds yet.'}</p>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th scope="col">Round</th>
                <th scope="col">When</th>
                <th scope="col">Player</th>
                <th scope="col" className="num">Bet</th>
                <th scope="col">Status</th>
                <th scope="col" className="num">Payout</th>
                <th scope="col" className="num">Tx</th>
              </tr>
            </thead>
            {shown.map((r) => {
              const isOpen = open.has(r.round)
              return (
                <tbody key={r.round} className={isOpen ? 'open' : undefined}>
                  <tr>
                    <td>
                      <button className="row-toggle" aria-expanded={isOpen} onClick={() => toggle(r.round)}>
                        <span aria-hidden="true">{isOpen ? '▾' : '▸'}</span> #{String(r.roundId)}
                      </button>
                    </td>
                    <td>
                      <When ms={r.startedMs} nowMs={nowMs} />
                    </td>
                    <td>
                      <Address value={r.player} wallet={wallet} />
                    </td>
                    <td className="num">{formatSui(r.betMist)}</td>
                    <td>
                      <span className={`status ${r.status}`} title={statusTitle(r)}>
                        {statusText(r)}
                      </span>
                    </td>
                    <td className="num">{r.returnedMist === null ? '—' : formatSui(r.returnedMist)}</td>
                    <td className="num">
                      <a href={`${TESTNET_EXPLORER_OBJECT}/${r.round}`} target="_blank" rel="noreferrer" title="Round object on Suiscan">
                        round ↗
                      </a>
                    </td>
                  </tr>
                  {isOpen &&
                    r.steps.map((s, i) => (
                      <tr key={`${s.digest}:${i}`} className="step">
                        <td className="label">{s.label}</td>
                        <td />
                        <td>
                          {s.subject ? '' : 'by '}
                          <Address value={s.subject ?? s.sender} wallet={wallet} />
                        </td>
                        <td />
                        <td className={s.tone ?? undefined}>{s.detail}</td>
                        <td />
                        <td className="num">
                          <a className="mono" href={`${TESTNET_EXPLORER_TX}/${s.digest}`} target="_blank" rel="noreferrer" title={s.digest}>
                            {s.digest.slice(0, 6)}… ↗
                          </a>
                        </td>
                      </tr>
                    ))}
                  {isOpen && (
                    <tr className="step-foot">
                      <td colSpan={7}>
                        {r.playerNet && (
                          <p className="player-net">
                            Player net{' '}
                            <strong className={r.playerNet.netMist < 0n ? 'loss' : 'gain'}>
                              {signed(r.playerNet.netMist)}
                            </strong>{' '}
                            <span className="muted">
                              = {r.playerNet.lines.map((l) => `${l.label.toLowerCase()} ${signed(l.mist)}`).join(' · ')}
                            </span>
                          </p>
                        )}
                        <p className="round-links">
                          <button className="link" onClick={() => onVerify(r.roundId)}>
                            Verify this round →
                          </button>
                        </p>
                      </td>
                    </tr>
                  )}
                </tbody>
              )
            })}
          </table>
        </div>
      )}
      {state.updatedMs !== null && (
        <p className="hint updated">
          {shown.length} round{shown.length === 1 ? '' : 's'} · updated {new Date(state.updatedMs).toLocaleTimeString()}
        </p>
      )}
    </section>
  )
}
