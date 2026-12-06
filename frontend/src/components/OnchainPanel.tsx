/**
 * On-chain play: follow the round bet from the Sakura 打つ handle on testnet. The round itself lives in
 * `usePlayRound` (App), shared with the handle and the omikuji wallet card; this panel shows its progress.
 * The operator (physics-service) draws the seed, submits and finalizes; once the seed is on-chain,
 * `onSeed` plays it with the normal board animation. Nothing from the chain is shown while the balls
 * are still falling (`stageOf`). After that the panel compares the submitted result with the page's
 * own replay (worded as "this page's replay", with the `npm run replay` command for a check that does
 * not trust the page). Both hashes are shown (`ResultHashes`): the operator's as soon as it is on-chain,
 * the replay's once the balls land, and the player may challenge while the window is open (anyone may; on a match the
 * warning says the bond would be lost). A challenged round shows its committee and their votes, and keeps them on screen once the round
 * is final (with the deciding vote); the verdict and the wallet's net show once the round is final. If the operator misses the round's submit
 * deadline, the player can take the bet back. Off unless a deployment is configured.
 */
import { useEffect, useState, type ReactNode } from 'react'
import { TESTNET_EXPLORER_OBJECT, TESTNET_EXPLORER_TX } from '@pachinko/chain'
import {
  canRefund,
  committeeVotes,
  replayCheck,
  settledCheck,
  type CommitteeVote,
  type OnchainStage,
  type SettledCheck,
} from '../hooks/useOnchainRound'
import type { PlayRound } from '../hooks/usePlayRound'
import { ONCHAIN } from '../onchain/deployment'
import { ReplayCommand } from './CopyValue'
import { ResultHashes } from './ResultHashes'
import { RoundSteps } from './RoundSteps'
import './OnchainPanel.css'

interface Props {
  /** The page's on-chain round (null when no deployment is configured). */
  readonly round: PlayRound | null
}

const STAGE_TEXT: Record<OnchainStage, string> = {
  idle: 'Pull 打つ to bet, and the round plays on the board. The operator then reports the result, and you check it against the board.',
  signing: 'Confirm the bet in your wallet…',
  waitingSeed: 'Bet locked. Waiting for Sui to draw the random seed…',
  playing: 'Seed drawn on-chain. Your round is playing on the board…',
  waitingResult: 'Waiting for the operator to report the result…',
  verifying: 'The operator reported its result. Anyone may challenge it until the window closes.',
  challenged: 'Challenged. A committee of 3 staked verifiers re-runs the seed and votes.',
  final: 'Round final.',
  refunded: 'The operator sent no result in time, so your bet was refunded.',
  error: 'Something went wrong.',
}

const VOTE_TEXT: Record<CommitteeVote, string> = {
  waiting: 'waiting for its vote…',
  matchesOperator: "voted ✓ matches the operator's result",
  differsFromOperator: "voted ✗ doesn't match the operator's result",
}

const CHECK_TEXT: Record<Exclude<SettledCheck, null>, string> = {
  match: "✓ The operator's result matches the board.",
  mismatch: "✗ The operator's result does not match the board.",
  unavailable: "The board was given another round before the balls landed, so the operator's result was not checked.",
  paid: "✓ The operator's result matches the board, and the round paid out on it.",
  unchallenged:
    "✗ The operator's result did not match the board, but nobody challenged it before the window closed, so the round paid out on the operator's result.",
  overturned:
    "✓ Challenge succeeded: the operator's result did not match the board. You were paid on the board's result.",
  upheld: "✓ Challenge failed: the operator's result was correct. It matches the board.",
}

function sui(mist: bigint): string {
  return `${Number(mist) / 1e9} SUI`
}

function shortAddress(address: string): string {
  return `${address.slice(0, 6)}…${address.slice(-4)}`
}

function clockTime(ms: number): string {
  return new Date(ms).toLocaleTimeString()
}

export function OnchainPanel({ round }: Props) {
  if (!round) {
    return (
      <Scroll seal="off" off>
        <p className="hint">{!ONCHAIN.enabled && ONCHAIN.reason}</p>
      </Scroll>
    )
  }
  return <ConnectedPanel round={round} />
}

type Seal = 'on' | 'bad' | 'off'
const SEAL_LABEL: Record<Seal, string> = {
  on: 'Seal: paid on the board result',
  bad: "Seal: the operator's result does not match the board",
  off: 'Seal: round not settled yet',
}

/** The round's seal: 印 once it paid out on the board's result, 否 when the operator's result is wrong. */
function sealFor(check: SettledCheck, final: boolean): Seal {
  if (check === 'mismatch' || check === 'unchallenged') return 'bad'
  if (final && (check === 'paid' || check === 'overturned' || check === 'upheld')) return 'on'
  return 'off'
}

/** Sakura's 検証 "this round" scroll: wooden rods, washi paper, a hanko seal at the foot. */
function Scroll({ seal, off = false, children }: { seal: Seal; off?: boolean; children: ReactNode }) {
  return (
    <section className={off ? 'onchain-panel scroll off' : 'onchain-panel scroll'} aria-label="On-chain play">
      <span className="rod" aria-hidden="true" />
      <div className="paper">
        <h2>
          <span lang="ja">検証</span> <small>this round</small>
        </h2>
        {children}
        <div className={`hanko ${seal}`} role="img" aria-label={SEAL_LABEL[seal]}>
          {seal === 'bad' ? '否' : '印'}
        </div>
      </div>
      <span className="rod bottom" aria-hidden="true" />
    </section>
  )
}

function ConnectedPanel({ round }: { readonly round: PlayRound }) {
  const { state, challenge, refund, replayAgain, stage, name, bondMist } = round
  const account = round.account === null ? null : { address: round.account }
  // Chain results stay hidden while the board is playing (stage 'playing').
  const check = stage === 'playing' ? null : replayCheck(state)
  // Once the round is final, the check says what paid out (no lingering ✗ after an overturn).
  const shownCheck = settledCheck(check, stage === 'final', state.resolution)
  // A one-second clock while the challenge window runs, for the countdown.
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (stage !== 'verifying') return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 1_000)
    return () => clearInterval(timer)
  }, [stage])
  const windowOpen = state.deadlineMs !== null && now < state.deadlineMs
  const secondsLeft = state.deadlineMs === null ? 0 : Math.max(0, Math.ceil((state.deadlineMs - now) / 1_000))
  // Anyone may challenge while the window is open; the check only tells the player how risky it is.
  const showChallenge = stage === 'verifying' && !state.challengeDigest
  const refundable = stage === 'waitingResult' && canRefund(state, Date.now())

  return (
    <Scroll seal={sealFor(shownCheck, stage === 'final')}>
      <p className="deployment">Sui testnet · deployment {name}</p>
      <RoundSteps stage={stage} challenged={state.dispute !== null || state.resolution !== null} />
      <p className="status" aria-live="polite">
        {state.error ?? STAGE_TEXT[stage]}
      </p>
      {shownCheck && <p className={`check ${shownCheck}`}>{CHECK_TEXT[shownCheck]}</p>}
      {state.submittedHash && (
        <ResultHashes
          submittedHash={state.submittedHash}
          replay={state.replay}
          replayHash={state.replayHash}
          paidHash={stage === 'final' ? state.paidHash : null}
        />
      )}
      {check === 'unavailable' && <button onClick={replayAgain}>Replay this round to check it</button>}
      {shownCheck && state.seedHex && state.roundId !== null && (
        <ReplayCommand
          intro="Don't want to trust this page's board? Check it yourself:"
          seedHex={state.seedHex}
          roundId={state.roundId}
        />
      )}
      {showChallenge && (
        <button
          className={check === 'mismatch' ? 'challenge' : 'challenge secondary'}
          onClick={() => void challenge()}
          disabled={!account || state.walletAction !== null || !windowOpen}
        >
          {state.walletAction === 'challenge'
            ? 'Confirm the challenge in your wallet…'
            : windowOpen
              ? `Challenge (${sui(bondMist)} bond) · ${secondsLeft} s left`
              : 'Challenge window closed'}
        </button>
      )}
      {showChallenge && check === 'mismatch' && windowOpen && state.deadlineMs !== null && (
        <p className="hint">
          Challenge and a committee of 3 verifiers re-runs the seed. If they agree with the board, the result is
          corrected and you win the operator's bond. If nobody challenges, the round pays out on the operator's result.
        </p>
      )}
      {showChallenge && check === 'match' && windowOpen && (
        <p className="hint">Anyone can challenge, but the operator's result matches the board: a challenge would lose the bond.</p>
      )}
      {stage === 'waitingResult' && state.submitDeadlineMs > 0 && !refundable && (
        <p className="hint">If no result arrives by {clockTime(state.submitDeadlineMs)}, you can take your bet back.</p>
      )}
      {refundable && (
        <button className="challenge" onClick={() => void refund()} disabled={!account || state.walletAction !== null}>
          {state.walletAction === 'refund'
            ? 'Confirm the refund in your wallet…'
            : `The operator missed its deadline: refund my bet (${sui(round.roundBetMist)})`}
        </button>
      )}
      {stage === 'final' && state.payoutCapped && (
        <p className="hint">
          The house couldn't cover this win ({sui(state.payoutCapped.owedMist)}), so it paid out everything it had:{' '}
          {sui(state.payoutCapped.paidMist)}.
        </p>
      )}
      {(stage === 'challenged' || stage === 'final') && state.dispute && (
        <div className="committee" role="group" aria-label="Committee votes">
          <p className="committee-title">Committee votes</p>
          {state.dispute.committee.length === 0 ? (
            <p className="hint">Drawing 3 verifiers at random…</p>
          ) : (
            <ul>
              {committeeVotes(state.dispute, state.submittedHash).map(({ verifier, vote }) => (
                <li key={verifier} className={vote}>
                  <span className="mono">{shortAddress(verifier)}</span>{' '}
                  {vote === 'waiting' && stage === 'final' ? 'did not vote' : VOTE_TEXT[vote]}
                </li>
              ))}
            </ul>
          )}
          <p className="hint">
            {stage === 'final'
              ? 'Voting closed: these votes decided the round (verdict below).'
              : `2 matching votes decide. Voting ends ${clockTime(state.dispute.deadlineMs)}.`}
          </p>
        </div>
      )}
      {state.actionError && <p className="error">{state.actionError}</p>}
      {state.roundObjectId && (
        <dl className="round-info">
          <dt>Round</dt>
          <dd>
            <a href={`${TESTNET_EXPLORER_OBJECT}/${state.roundObjectId}`} target="_blank" rel="noreferrer">
              #{state.roundId?.toString()}
            </a>
          </dd>
          {state.createDigest && (
            <>
              <dt>Bet tx</dt>
              <dd className="mono">
                <a href={`${TESTNET_EXPLORER_TX}/${state.createDigest}`} target="_blank" rel="noreferrer">
                  {state.createDigest.slice(0, 10)}…
                </a>
              </dd>
            </>
          )}
          {state.refundDigest && (
            <>
              <dt>Refund tx</dt>
              <dd className="mono">
                <a href={`${TESTNET_EXPLORER_TX}/${state.refundDigest}`} target="_blank" rel="noreferrer">
                  {state.refundDigest.slice(0, 10)}…
                </a>
              </dd>
            </>
          )}
          {state.challengeDigest && (
            <>
              <dt>Challenge tx</dt>
              <dd className="mono">
                <a href={`${TESTNET_EXPLORER_TX}/${state.challengeDigest}`} target="_blank" rel="noreferrer">
                  {state.challengeDigest.slice(0, 10)}…
                </a>
              </dd>
            </>
          )}
          {state.resolution && stage === 'final' && (
            <>
              <dt>Verdict</dt>
              <dd>
                {state.resolution.operatorHonest ? 'Operator honest' : 'Operator forged the result'}
                {state.resolution.byCommittee ? ' (by the committee)' : ' (by the admin fallback)'};{' '}
                {sui(state.resolution.awardMist)} →{' '}
                {state.resolution.winner === account?.address ? 'you' : shortAddress(state.resolution.winner)}
              </dd>
            </>
          )}
        </dl>
      )}
    </Scroll>
  )
}
