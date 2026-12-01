/**
 * The omikuji (fortune slip) wallet card on the Play view: the wallet connection, then what this
 * round does to the wallet: BET, PAYOUT (and any bond line), and 吉 NET from `settlement()`.
 * Before the round is final the bet is shown and the rest are dashes.
 */
import type { ReactNode } from 'react'
import type { Settlement } from '../onchain/settlement'
import './OmikujiCard.css'

interface Props {
  /** The wallet connection (WalletPanel), or null when on-chain play is off. */
  readonly wallet: ReactNode
  readonly betMist: bigint
  /** This round's lines for the connected wallet, once final or refunded. */
  readonly settlement: Settlement | null
}

function sui(mist: bigint): string {
  return `${Number(mist) / 1e9} SUI`
}

/** `+0.01 SUI` / `−0.01 SUI` (a zero shows as `0 SUI`). */
function signedSui(mist: bigint): string {
  if (mist === 0n) return sui(0n)
  return mist > 0n ? `+${sui(mist)}` : `−${sui(-mist)}`
}

export function OmikujiCard({ wallet, betMist, settlement }: Props) {
  const lines = settlement
    ? settlement.lines.map((line) => ({ label: line.label.toUpperCase(), value: signedSui(line.mist) }))
    : [
        { label: 'BET', value: sui(betMist) },
        { label: 'PAYOUT', value: '—' },
      ]
  const net = settlement ? settlement.netMist : null
  return (
    <section className="omikuji" aria-label="Wallet">
      <span className="omikuji-tab" aria-hidden="true" />
      <h2>
        <span lang="ja">おみくじ</span> · wallet
      </h2>
      {wallet}
      <table className="omikuji-lines">
        <tbody>
          {lines.map((line) => (
            <tr key={line.label}>
              <th scope="row">{line.label}</th>
              <td>{line.value}</td>
            </tr>
          ))}
          <tr className={net === null ? 'net' : `net ${net < 0n ? 'loss' : 'gain'}`}>
            <th scope="row">
              <span lang="ja">吉</span> NET
            </th>
            <td>{net === null ? '—' : signedSui(net)}</td>
          </tr>
        </tbody>
      </table>
    </section>
  )
}
