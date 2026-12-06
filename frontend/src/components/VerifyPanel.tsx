/**
 * Verify page, as the Sakura 検証 scroll: look up any round of the deployment on the chain, or paste a
 * seed, and check it by watching it. A round number reads what the chain records (seed, submitted and
 * paid result hashes, the challenge history with committee votes and verdict, payout or refund) and
 * plays the round on the board. When the balls land, the replay's hash is the check: the four-step
 * checklist (`verifyChecklist`) fills in and the seal shows 印 when all pass, 否 when one fails. A pasted
 * seed has no chain record, so it proves only the replay. If the board is busy with another round, a
 * chain round waits for a "Replay on the board" click (which would stop that round). The per-pocket
 * chart comes from the board once it shows this round. `npm run replay` checks the same round without
 * trusting this website. Link: `#verify/<round>`.
 */
import { useEffect, useRef, useState, type FormEvent } from 'react'
import type { ClientWithCoreApi } from '@mysten/sui/client'
import { toHex } from '@mysten/sui/utils'
import {
  RoundStatus,
  TESTNET_EXPLORER_ACCOUNT,
  TESTNET_EXPLORER_OBJECT,
  fromOnchainOutcomes,
  type Deployment,
} from '@pachinko/chain'
import { DEFAULT_CONFIG } from '@pachinko/physics'
import { useVerifyRound, type BoardReplay, type VerifiedRound } from '../hooks/useVerifyRound'
import { checkRoundId, checkSeed, normalizeSeed } from '../lib/validation'
import {
  paidHash,
  sealOf,
  verdictOf,
  verifyChecklist,
  type CheckId,
  type CheckState,
  type Verdict,
} from '../onchain/verify'
import { shortHex } from '../lib/hex'
import { CopyValue, ReplayCommand } from './CopyValue'
import './VerifyPanel.css'

/** What the board shows: which round, its balls per pocket so far, and its 3 paying pockets. */
export interface BoardTally {
  readonly seedHex: string | null
  readonly roundId: bigint | null
  readonly perPocket: readonly number[]
  /** The round's active pockets (docs/SPEC.md §8), or null when unknown. */
  readonly active?: readonly number[] | null
}

interface Props {
  readonly deployment: Deployment
  readonly client: ClientWithCoreApi
  /** Round to verify on open (from the link), or null. */
  readonly initialRound: bigint | null
  /** Called with each round verified, so the link can follow. */
  readonly onRoundChange: (roundId: bigint) => void
  /** Plays a round on the board; resolves with the replay's result hash once the balls land (null if cut short). */
  readonly playOnBoard: (seedHex: string, roundId: bigint) => Promise<string | null>
  /** The board is playing a round: don't take it over without a click. */
  readonly boardBusy: boolean
  /** Passes on the operator's claimed outcomes (shown next to the board's counts). */
  readonly onClaim: (seedHex: string, roundId: bigint, outcomes: readonly number[]) => void
  /** The board's per-pocket counts, for the chart (shown only while the board shows this round). */
  readonly board?: BoardTally | null
}

const VERDICT_TEXT: Record<Verdict, string> = {
  verified: "✓ Verified: the operator's result matches the board, and the player was paid on it.",
  caught: "✓ Challenge succeeded: the operator's result was wrong, so the player was paid on the board's result.",
  upheld: "✓ Challenge failed: the operator's result was correct. The player was paid on the board's result.",
  unchallenged:
    "✗ The operator's result does not match the board, but nobody challenged it in time, so the player was paid on the wrong result.",
  paidMismatch: '✗ The player was paid on a result that does NOT match the board, even after a challenge.',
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

const CHECK_TITLE: Record<CheckId, string> = {
  seed: 'Seed came from Sui randomness',
  replay: 'Replayed in your browser',
  operator: "Matches the operator's submission",
  paid: 'Paid on-chain',
}

const ICON: Record<CheckState, string> = { ok: '✓', bad: '✗', wait: '…', na: '–' }
const STATE_NAME: Record<CheckState, string> = { ok: 'passed', bad: 'failed', wait: 'waiting', na: 'not applicable' }

const SEAL_LABEL = {
  on: 'Seal: all four checks passed',
  bad: 'Seal: a check failed',
  off: 'Seal: not all checks done',
} as const

const sui = (mist: bigint | string) => `${Number(mist) / 1e9} SUI`
const hashOf = (bytes: number[]) => toHex(Uint8Array.from(bytes))

/** A seed pasted by hand, replayed on the board (no chain record). */
interface PastedSeed {
  readonly seedHex: string
  readonly roundId: bigint
  readonly replay: BoardReplay
  readonly replayHash: string | null
}

export function VerifyPanel({
  deployment,
  client,
  initialRound,
  onRoundChange,
  playOnBoard,
  boardBusy,
  onClaim,
  board = null,
}: Props) {
  const { state, verify, replayOnBoard, ownReplayPlaying } = useVerifyRound(deployment, client, playOnBoard)
  // Busy with someone else's round (e.g. an on-chain round from the Play view), not an earlier Verify replay.
  const boardTaken = boardBusy && !ownReplayPlaying
  const [input, setInput] = useState(initialRound?.toString() ?? '')
  const [inputError, setInputError] = useState<string | null>(null)
  const [seedInput, setSeedInput] = useState('')
  const [seedRound, setSeedRound] = useState('1')
  const [seedError, setSeedError] = useState<string | null>(null)
  const [pasted, setPasted] = useState<PastedSeed | null>(null)

  // The round picked elsewhere (the link, or YourRounds on the left): show it in the box and verify it,
  // unless it is the round this panel just looked up itself (lookUp already verified it).
  const lookedUp = useRef<bigint | null>(null)
  useEffect(() => {
    if (initialRound === null || initialRound === lookedUp.current) return
    lookedUp.current = initialRound
    setInput(initialRound.toString())
    setInputError(null)
    setPasted(null)
    void verify(initialRound)
  }, [initialRound, verify])

  useEffect(() => {
    if (state.status !== 'done') return
    const { seedHex, round, history } = state.result
    if (seedHex && history.submitted) onClaim(seedHex, round.roundId, fromOnchainOutcomes(history.submitted.outcomes))
  }, [state, onClaim])

  // Each verified round plays on the board by itself (that replay is the check), unless the board is busy.
  const autoReplay =
    pasted === null && state.status === 'done' && state.replay === 'none' && state.result.canReplay && !boardTaken
  useEffect(() => {
    if (autoReplay) void replayOnBoard()
  }, [autoReplay, replayOnBoard])

  const lookUp = (e: FormEvent) => {
    e.preventDefault()
    const problem = checkRoundId(input)
    setInputError(problem)
    if (problem !== null) return
    const roundId = BigInt(input.trim())
    setPasted(null)
    lookedUp.current = roundId
    onRoundChange(roundId)
    void verify(roundId)
  }

  const replaySeed = (e: FormEvent) => {
    e.preventDefault()
    const problem = checkSeed(seedInput) ?? checkRoundId(seedRound)
    setSeedError(problem)
    if (problem !== null) return
    const seedHex = normalizeSeed(seedInput)
    const roundId = BigInt(seedRound.trim())
    setPasted({ seedHex, roundId, replay: 'playing', replayHash: null })
    void playOnBoard(seedHex, roundId).then((replayHash) =>
      setPasted((p) =>
        p && p.seedHex === seedHex && p.roundId === roundId
          ? { ...p, replay: replayHash ? 'done' : 'interrupted', replayHash }
          : p,
      ),
    )
  }

  const chain = pasted === null && state.status === 'done' ? state : null
  const shownSeed = pasted ? pasted.seedHex : (chain?.result.seedHex ?? null)
  const shownRound = pasted ? pasted.roundId : (chain?.result.round.roundId ?? null)
  const checks = pasted ? pastedChecks(pasted) : chain ? chainChecks(chain.result) : null
  const seal = checks ? sealOf(checks) : 'off'
  const boardShowsIt =
    board !== null && shownSeed !== null && board.seedHex === shownSeed && board.roundId === shownRound

  return (
    <section className="verify-panel scroll" aria-label="Verify a round">
      <span className="rod" aria-hidden="true" />
      <div className="paper">
        <h2>
          <span lang="ja">検証</span> <small>verify a round</small>
        </h2>
        <form className="vf-line" onSubmit={lookUp}>
          <label htmlFor="vf-id">Round no.</label>
          <input id="vf-id" value={input} onChange={(e) => setInput(e.target.value)} inputMode="numeric" />
          <button type="submit" className="ghost-btn" disabled={state.status === 'loading'}>
            Verify
          </button>
        </form>
        {inputError && <p className="error">{inputError}</p>}
        <form className="vf-seed" onSubmit={replaySeed}>
          <div className="vf-line">
            <label htmlFor="vf-seed">Seed</label>
            <input
              id="vf-seed"
              value={seedInput}
              onChange={(e) => setSeedInput(e.target.value)}
              spellCheck={false}
              autoComplete="off"
              placeholder="64 hex characters"
            />
          </div>
          <div className="vf-line">
            <label htmlFor="vf-round">Round</label>
            <input id="vf-round" value={seedRound} onChange={(e) => setSeedRound(e.target.value)} inputMode="numeric" />
            <button type="submit" className="ghost-btn">
              Replay seed
            </button>
          </div>
        </form>
        {seedError && <p className="error">{seedError}</p>}

        {!pasted && state.status === 'idle' && (
          <p className="hint">Look up any round on the chain, or paste a seed, and watch it replay on the board.</p>
        )}
        {!pasted && state.status === 'loading' && (
          <p className="hint">Reading round #{state.roundId.toString()} from the chain…</p>
        )}
        {!pasted && state.status === 'error' && <p className="error">{state.error}</p>}

        {checks && (
          <>
            <ol className="vf-checks" aria-label="Checks">
              {checks.map((c, i) => (
                <li key={c.id} className={`vf-check ${c.state}`}>
                  <span className="vf-num">{i + 1}</span>
                  <span className="vf-icon" aria-hidden="true">
                    {ICON[c.state]}
                  </span>
                  <span className="vf-text">
                    <span className="vf-title">{CHECK_TITLE[c.id]}</span>
                    <span className="sr-only"> ({STATE_NAME[c.state]})</span>
                    <span className="vf-detail">
                      {checkDetail(c.id, c.state, chain?.result ?? null, pasted, chain?.replay ?? 'none', boardTaken)}
                    </span>
                  </span>
                </li>
              ))}
            </ol>
            <div className={`hanko ${seal}`} role="img" aria-label={SEAL_LABEL[seal]}>
              {seal === 'bad' ? '否' : '印'}
            </div>
          </>
        )}

        {boardShowsIt && board && <PocketChart perPocket={board.perPocket} active={board.active ?? null} />}

        {chain && (
          <Report
            result={chain.result}
            replay={chain.replay}
            onReplay={() => void replayOnBoard()}
            boardBusy={boardTaken}
          />
        )}
        {pasted && (
          <dl className="vf-record">
            <dt>Seed</dt>
            <CopyValue label="seed" value={pasted.seedHex} />
            <dt>Round</dt>
            <dd>{pasted.roundId.toString()}</dd>
            {pasted.replayHash && (
              <>
                <dt>Board</dt>
                <CopyValue label="board hash" value={pasted.replayHash} />
              </>
            )}
          </dl>
        )}
        {shownSeed && shownRound !== null && (
          <ReplayCommand intro="Check it without trusting this website:" seedHex={shownSeed} roundId={shownRound} />
        )}
      </div>
      <span className="rod bottom" aria-hidden="true" />
    </section>
  )
}

function chainChecks(result: VerifiedRound) {
  const { round, seedHex, canReplay, replayHash, history } = result
  return verifyChecklist({
    onchain: true,
    seedDrawn: seedHex !== null,
    canReplay,
    replayHash,
    submittedHash: history.submitted ? hashOf(history.submitted.result_hash) : null,
    paidHash: paidHash(history),
    refunded: round.status === RoundStatus.Refunded,
  })
}

function pastedChecks(p: PastedSeed) {
  return verifyChecklist({
    onchain: false,
    seedDrawn: true,
    canReplay: true,
    replayHash: p.replayHash,
    submittedHash: null,
    paidHash: null,
    refunded: false,
  })
}

/** The line under each check. */
function checkDetail(
  id: CheckId,
  state: CheckState,
  result: VerifiedRound | null,
  pasted: PastedSeed | null,
  replay: BoardReplay,
  boardBusy: boolean,
) {
  const allBalls = `All ${DEFAULT_CONFIG.timing.ballsPerRound} balls replayed in this browser.`
  if (pasted) {
    if (id === 'replay') {
      if (state === 'ok') return allBalls
      return pasted.replay === 'interrupted' ? 'The replay was stopped before the balls landed.' : 'Replaying on the board…'
    }
    return 'A pasted seed has no chain record: look the round up by number to check this.'
  }
  if (!result) return null
  const { round, seedHex, history } = result
  switch (id) {
    case 'seed':
      return state === 'ok' ? (
        <>
          Drawn on-chain by Sui randomness ·{' '}
          <a href={`${TESTNET_EXPLORER_OBJECT}/${round.objectId}`} target="_blank" rel="noreferrer">
            round #{round.roundId.toString()} ↗
          </a>
        </>
      ) : (
        'The seed is not drawn yet.'
      )
    case 'replay':
      if (state === 'ok') return allBalls
      if (state === 'na') return `This round uses physics ${round.configVersion}; this page runs ${DEFAULT_CONFIG.version}.`
      return waitingText(result, replay, boardBusy, seedHex)
    case 'operator':
      if (state === 'ok') return "The operator submitted exactly the board's result."
      if (state === 'bad') return 'The operator submitted a result the board does not give.'
      if (state === 'na') return 'No result was submitted: the bet was refunded.'
      return history.submitted ? 'Compared once the replay lands.' : "Waiting for the operator's result."
    case 'paid':
      if (state === 'ok' && history.finalized) return `Paid ${sui(history.finalized.payout)} on the board's result.`
      if (state === 'bad') return 'Paid on a result the board does not give.'
      if (state === 'na') return 'Nothing was paid out: the bet was refunded.'
      return history.finalized ? 'Compared once the replay lands.' : 'Not paid out yet.'
  }
}

/** What the replay check says while it has no hash yet. */
function waitingText(result: VerifiedRound, replay: BoardReplay, boardBusy: boolean, seedHex: string | null): string {
  if (seedHex === null) return 'The seed is not drawn yet, so there is nothing to replay.'
  if (!result.canReplay) return "This page can't replay this round."
  if (replay === 'playing') return 'Replaying the round on the board…'
  if (replay === 'interrupted') return 'The replay was stopped before the balls landed, so it was not checked.'
  if (boardBusy) return 'The board is busy with another round. Replay this one on the board to check it.'
  return 'Waiting for the replay.'
}

/** Balls per pocket; the round's active (paying) pockets are gold. */
function PocketChart({ perPocket, active }: { perPocket: readonly number[]; active: readonly number[] | null }) {
  const max = Math.max(1, ...perPocket)
  return (
    <ol className="vf-pockets" aria-label="Balls per pocket">
      {perPocket.map((n, id) => {
        const pays = active?.includes(id) ?? false
        return (
          <li key={id} className={pays ? 'vf-pk active' : 'vf-pk'}>
            <span className="vf-n">{n}</span>
            <span className="vf-bar" style={{ height: `${Math.round((n / max) * 64) + 2}px` }} aria-hidden="true" />
            <span className="vf-m">
              #{id}
              {pays && <span className="visually-hidden"> (pays)</span>}
            </span>
          </li>
        )
      })}
    </ol>
  )
}

interface ReportProps {
  readonly result: VerifiedRound
  readonly replay: BoardReplay
  readonly onReplay: () => void
  readonly boardBusy: boolean
}

/** The chain record behind the checks: verdict, hashes, challenge, committee, payout. */
function Report({ result, replay, onReplay, boardBusy }: ReportProps) {
  const { round, betMist, seedHex, canReplay, replayHash, history } = result
  const paid = paidHash(history)
  const submitted = history.submitted ? hashOf(history.submitted.result_hash) : null
  const verdict = replayHash ? verdictOf(round.status, history, replayHash) : null

  return (
    <div className="report">
      {verdict && <p className={`verdict ${verdict}`}>{VERDICT_TEXT[verdict]}</p>}
      {seedHex && canReplay && (
        <div className="replay">
          <button type="button" className="ghost-btn" onClick={onReplay} disabled={replay === 'playing'}>
            {replay === 'playing' ? 'Replaying…' : 'Replay on the board'}
          </button>
          {boardBusy && replay !== 'playing' && (
            <span className="hint">The board is playing another round: replaying stops it.</span>
          )}
        </div>
      )}
      <details className="vf-record-box">
        <summary>Chain record</summary>
        <dl className="vf-record">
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
          {replayHash && (
            <>
              <dt>Board</dt>
              <CopyValue label="board hash" value={replayHash} />
            </>
          )}
          {submitted && <HashRow label="Operator submitted" hash={submitted} replayHash={replayHash} />}
          {paid && <HashRow label="Paid on" hash={paid} replayHash={replayHash} />}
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
                      <li key={member} className={voteClass(voteHash, submitted)}>
                        <span className="mono">{shortHex(member)}</span> {voteText(voteHash, submitted)}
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
        {(replayHash || submitted || paid) && (
          <p className="hint">
            Each hash is a fingerprint (SHA-256) of where the round's 100 balls landed.
            {replayHash && ' On these hashes, ✓ = same as the board, ✗ = different.'}
          </p>
        )}
      </details>
    </div>
  )
}

function HashRow({ label, hash, replayHash }: { label: string; hash: string; replayHash: string | null }) {
  const match = replayHash === null ? null : hash === replayHash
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

/** How a committee vote reads: against the operator's submitted result, which is what the vote decides. */
function voteText(voteHash: string | null, submitted: string | null): string {
  if (voteHash === null) return 'no vote'
  return voteHash === submitted ? "voted ✓ matches the operator's result" : "voted ✗ doesn't match the operator's result"
}

function voteClass(voteHash: string | null, submitted: string | null): string {
  if (voteHash === null) return 'waiting'
  return voteHash === submitted ? 'matchesOperator' : 'differsFromOperator'
}
