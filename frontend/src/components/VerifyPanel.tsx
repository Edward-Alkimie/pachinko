/**
 * Verify page: look up any round of the deployment on the chain and check it. Enter a round number; the
 * page shows what the chain records (seed, submitted and paid result hashes, the challenge history with
 * committee votes and verdict, payout or refund) and re-runs the round's seed in your browser with the
 * engine of the round's physics version (a Web Worker, a few seconds): that check's hash gives each hash
 * its ✓/✗ and the verdict, and the balls where the submitted result differs are named one by one.
 * Watching the round play is optional: on the board (v1) or on Lantern Falls (v2). If it ever lands
 * differently from the check, the page says so. `npm run replay` checks the same round without trusting
 * this website. Link: `#verify/<round>`.
 */
import { useEffect, useState, type FormEvent } from 'react'
import type { ClientWithCoreApi } from '@mysten/sui/client'
import { toHex } from '@mysten/sui/utils'
import {
  RoundStatus,
  TESTNET_EXPLORER_ACCOUNT,
  TESTNET_EXPLORER_OBJECT,
  fromOnchainBalls,
  type Deployment,
} from '@pachinko/chain'
import { FLAG_BLESSED, FLAG_JUMPED, engineFor, type RecordDiff } from '@pachinko/physics'
import { useVerifyRound, type BoardWatch, type Check, type VerifiedRound, type WatchOnBoard } from '../hooks/useVerifyRound'
import { checkRoundId } from '../lib/validation'
import { paidHash, verdictOf, type Verdict } from '../onchain/verify'
import { shortHex } from '../lib/hex'
import type { Checker } from '../replay/checker'
import { CopyValue, ReplayCommand } from './CopyValue'
import './VerifyPanel.css'

interface Props {
  readonly deployment: Deployment
  readonly client: ClientWithCoreApi
  /** Round to verify on open (from the link), or null. */
  readonly initialRound: bigint | null
  /** Called with each round verified, so the link can follow. */
  readonly onRoundChange: (roundId: bigint) => void
  /** Plays a round to watch (board or Lantern Falls by version); resolves with its hash once the balls land. */
  readonly watchOnBoard: WatchOnBoard
  /** The board is playing a round: watching would stop it. */
  readonly boardBusy: boolean
  /** Passes on the operator's claimed outcomes (shown next to the board's counts). */
  readonly onClaim: (seedHex: string, roundId: bigint, outcomes: readonly number[]) => void
  /** The physics check (tests pass the inline one). */
  readonly checker?: Checker
}

const VERDICT_TEXT: Record<Verdict, string> = {
  verified: "✓ Verified: the operator's result matches this page's check, and the player was paid on it.",
  caught: "✓ The operator's forged result was challenged and overturned; the player was paid on this page's check.",
  upheld: "✓ A challenge failed (the operator was honest); the player was paid on this page's check.",
  unchallenged:
    "✗ The operator's result does not match this page's check, but nobody challenged it in time, so the player was paid on the wrong result.",
  paidMismatch: "✗ The player was paid on a result that does NOT match this page's check, even after a challenge.",
  refunded: 'No result arrived in time, so the bet was refunded.',
  inProgress: 'This round is not settled yet.',
}

const STATUS_NAME: Record<RoundStatus, string> = {
  [RoundStatus.BetLocked]: 'bet locked',
  [RoundStatus.Seeded]: 'seeded',
  [RoundStatus.Submitted]: 'result submitted',
  [RoundStatus.Challenged]: 'challenged',
  [RoundStatus.Finalized]: 'final',
  [RoundStatus.Refunded]: 'refunded',
}

/** At most this many differing balls are listed one by one. */
const DIFFS_SHOWN = 8

const sui = (mist: bigint | string) => `${Number(mist) / 1e9} SUI`
const hashOf = (bytes: number[]) => toHex(Uint8Array.from(bytes))

export function VerifyPanel({ deployment, client, initialRound, onRoundChange, watchOnBoard, boardBusy, onClaim, checker }: Props) {
  const { state, verify, watchOnBoard: watch, ownWatchPlaying } = useVerifyRound(deployment, client, watchOnBoard, checker)
  // Busy with someone else's round (e.g. an on-chain round from the Play view), not an earlier Verify watch.
  const boardTaken = boardBusy && !ownWatchPlaying
  const [input, setInput] = useState(initialRound?.toString() ?? '')
  const [inputError, setInputError] = useState<string | null>(null)

  useEffect(() => {
    if (initialRound !== null) void verify(initialRound)
  }, [initialRound, verify])

  const shown = state.status === 'done' ? state.result : null
  useEffect(() => {
    if (!shown) return
    const { seedHex, round, history } = shown
    if (seedHex && history.submitted) onClaim(seedHex, round.roundId, fromOnchainBalls(history.submitted.balls).map((b) => b.pocket))
  }, [shown, onClaim])

  const submit = (e: FormEvent) => {
    e.preventDefault()
    const problem = checkRoundId(input)
    setInputError(problem)
    if (problem !== null) return
    const roundId = BigInt(input.trim())
    onRoundChange(roundId)
    void verify(roundId)
  }

  return (
    <section className="verify-panel" aria-label="Verify a round">
      <form onSubmit={submit}>
        <label>
          Round #
          <input value={input} onChange={(e) => setInput(e.target.value)} inputMode="numeric" />
        </label>
        <button type="submit" disabled={state.status === 'loading'}>
          Verify
        </button>
      </form>
      {inputError && <p className="error">{inputError}</p>}
      {state.status === 'idle' && <p className="hint">Look up any round on the chain; this page re-runs it to check it.</p>}
      {state.status === 'loading' && <p className="hint">Reading round #{state.roundId.toString()} from the chain…</p>}
      {state.status === 'error' && <p className="error">{state.error}</p>}
      {state.status === 'done' && (
        <Report result={state.result} check={state.check} watch={state.watch} onWatch={() => void watch()} boardBusy={boardTaken} />
      )}
    </section>
  )
}

interface ReportProps extends Pick<Props, 'boardBusy'> {
  readonly result: VerifiedRound
  readonly check: Check
  readonly watch: BoardWatch
  readonly onWatch: () => void
}

function Report({ result, check, watch, onWatch, boardBusy }: ReportProps) {
  const { round, betMist, seedHex, canReplay, history } = result
  const checkHash = check.status === 'done' ? check.replay.resultHash : null
  const paid = paidHash(history)
  const submitted = history.submitted ? hashOf(history.submitted.result_hash) : null
  const verdict = checkHash ? verdictOf(round.status, history, checkHash) : null
  const onLanternFalls = engineFor(round.configVersion) === 'v2'

  return (
    <div className="report">
      {verdict && <p className={`verdict ${verdict}`}>{VERDICT_TEXT[verdict]}</p>}
      {!verdict && <p className="hint">{waitingText(result, check)}</p>}
      {check.status === 'done' && (
        <p className="hint">
          Re-run in your browser with physics {check.replay.version} · checked in {(check.ms / 1000).toFixed(1)} s
        </p>
      )}
      <dl>
        <dt>Round</dt>
        <dd>
          <a href={`${TESTNET_EXPLORER_OBJECT}/${round.objectId}`} target="_blank" rel="noreferrer">
            #{round.roundId.toString()}
          </a>{' '}
          · {STATUS_NAME[round.status]}
        </dd>
        <dt>Bet</dt>
        <dd>{sui(betMist)}</dd>
        <dt>Player</dt>
        <dd className="mono">
          <a href={`${TESTNET_EXPLORER_ACCOUNT}/${round.player}`} target="_blank" rel="noreferrer">
            {shortHex(round.player)}
          </a>
        </dd>
        <dt>Seed</dt>
        {seedHex ? <CopyValue label="seed" value={seedHex} /> : <dd>not drawn yet</dd>}
        {checkHash && (
          <>
            <dt>This page's check</dt>
            <CopyValue label="check hash" value={checkHash} />
          </>
        )}
        {submitted && <HashRow label="Operator submitted" hash={submitted} checkHash={checkHash} />}
        {check.status === 'done' && check.diff && (
          <>
            <dt>Balls</dt>
            <dd>
              <BallDiffs diff={check.diff} total={check.replay.balls.length} />
            </dd>
          </>
        )}
        {paid && <HashRow label="Paid on" hash={paid} checkHash={checkHash} />}
        {history.challenged && (
          <>
            <dt>Challenged by</dt>
            <dd className="mono">{shortHex(history.challenged.challenger)}</dd>
          </>
        )}
        {history.committee && (
          <>
            <dt>Committee</dt>
            <dd>
              <ul className="committee">
                {history.committee.committee.map((member) => {
                  const vote = history.votes.find((v) => v.voter === member)
                  const voteHash = vote ? hashOf(vote.result_hash) : null
                  return (
                    <li key={member} className={voteClass(voteHash, checkHash)}>
                      <span className="mono">{shortHex(member)}</span> {voteText(voteHash, checkHash, submitted)}
                    </li>
                  )
                })}
              </ul>
            </dd>
          </>
        )}
        {history.resolved && (
          <>
            <dt>Verdict</dt>
            <dd>
              {history.resolved.operator_honest ? 'operator honest' : 'operator forged the result'} (
              {history.resolved.by_committee ? 'committee' : 'admin fallback'}); {sui(history.resolved.award)} →{' '}
              <span className="mono">{shortHex(history.resolved.winner)}</span>
            </dd>
          </>
        )}
        {history.finalized && (
          <>
            <dt>Payout</dt>
            <dd>{sui(history.finalized.payout)}</dd>
          </>
        )}
        {history.refunded && (
          <>
            <dt>Refunded</dt>
            <dd>{sui(history.refunded.amount)}</dd>
          </>
        )}
      </dl>
      {(checkHash || submitted || paid) && (
        <p className="hint">
          Each hash is a fingerprint (SHA-256) of how the round's balls landed.
          {checkHash && " ✓ = same as this page's check, ✗ = different."}
        </p>
      )}
      {seedHex && canReplay && (
        <div className="replay">
          <button type="button" onClick={onWatch} disabled={watch.status === 'playing'}>
            {watch.status === 'playing' ? 'Playing…' : onLanternFalls ? 'Watch it on Lantern Falls' : 'Watch it on the board'}
          </button>
          {boardBusy && watch.status !== 'playing' && (
            <span className="hint">The board is playing another round: watching stops it.</span>
          )}
          <WatchNote watch={watch} checkHash={checkHash} />
        </div>
      )}
      {seedHex && (
        <ReplayCommand
          intro="Check it without trusting this website:"
          seedHex={seedHex}
          roundId={round.roundId}
          version={round.configVersion}
        />
      )}
    </div>
  )
}

/** What the page says while it has no verdict. */
function waitingText(result: VerifiedRound, check: Check): string {
  const { round, seedHex, canReplay } = result
  if (seedHex === null) return 'The seed is not drawn yet, so there is nothing to check.'
  if (!canReplay) return `This round uses physics ${round.configVersion}, which this page does not have, so it can't check it.`
  if (check.status === 'checking') return "Checking: re-running the round's seed in your browser…"
  if (check.status === 'error') return `The check failed: ${check.error}`
  return 'This is what the chain records.'
}

function WatchNote({ watch, checkHash }: { watch: BoardWatch; checkHash: string | null }) {
  if (watch.status === 'interrupted') {
    return <span className="hint">The replay was stopped before the balls landed (the check above still stands).</span>
  }
  if (watch.status !== 'done' || checkHash === null) return null
  if (watch.hash === checkHash) return <span className="hint match">✓ The board's replay landed the same way as this page's check.</span>
  return (
    <span className="mismatch">
      ⚠ The board's replay ({shortHex(watch.hash)}) differs from this page's check: this browser computes the physics
      differently. Trust the command below instead.
    </span>
  )
}

/** One ball's record in words: "pocket 3, 2 bonus, blessed" or "lost". */
function ballText(b: { pocket: number; bonus: number; flags: number } | null): string {
  if (b === null) return 'no ball'
  const parts = [b.pocket < 0 ? 'lost' : `pocket ${b.pocket}`]
  if (b.bonus > 0) parts.push(`${b.bonus} bonus`)
  if (b.flags & FLAG_BLESSED) parts.push('blessed')
  if (b.flags & FLAG_JUMPED) parts.push('jumped')
  return parts.join(', ')
}

function BallDiffs({ diff, total }: { diff: readonly RecordDiff[]; total: number }) {
  if (diff.length === 0) return <span className="match">all {total} balls match the check</span>
  return (
    <>
      <span className="mismatch">
        ✗ {diff.length} of {total} balls differ
      </span>
      <ul className="ball-diffs">
        {diff.slice(0, DIFFS_SHOWN).map((d) => (
          <li key={d.ballId}>
            ball {d.ballId}: submitted {ballText(d.claimed)} · check {ballText(d.replay)}
          </li>
        ))}
        {diff.length > DIFFS_SHOWN && <li>… and {diff.length - DIFFS_SHOWN} more</li>}
      </ul>
    </>
  )
}

function HashRow({ label, hash, checkHash }: { label: string; hash: string; checkHash: string | null }) {
  const match = checkHash === null ? null : hash === checkHash
  return (
    <>
      <dt>{label}</dt>
      <CopyValue
        label={`${label.toLowerCase()} hash`}
        value={hash}
        className={match === null ? '' : match ? 'match' : 'mismatch'}
        mark={match === null ? undefined : match ? '✓' : '✗'}
      />
    </>
  )
}

/** How a committee vote reads: against the check once it is done, else against the submitted result. */
function voteText(voteHash: string | null, checkHash: string | null, submitted: string | null): string {
  if (voteHash === null) return 'no vote'
  if (checkHash !== null) return voteHash === checkHash ? 'voted ✓ same as the check' : 'voted ✗ a different result'
  return voteHash === submitted ? 'voted: the submitted result is right' : 'voted: the submitted result is wrong'
}

function voteClass(voteHash: string | null, checkHash: string | null): string {
  if (voteHash === null) return 'waiting'
  if (checkHash === null) return 'voted'
  return voteHash === checkHash ? 'agrees' : 'disagrees'
}
