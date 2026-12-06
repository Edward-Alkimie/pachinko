/**
 * usePlayRound: the page's one on-chain round, shared by the Sakura play controls. App calls it
 * once; the bet picker uses `bet` / `setBet` / `betLimit`, the 打つ handle `playBet` (plays the chosen bet),
 * the omikuji card the wallet's `settlement`, and OnchainPanel the round's progress, hashes, challenge and refund.
 *
 * Returns null when no deployment is configured (ONCHAIN.enabled is false). The choice is made once
 * when the module loads, so the same hooks run on every render.
 */
import { useCallback, useEffect, useState } from 'react'
import { useCurrentAccount } from '@mysten/dapp-kit-react'
import type { Deployment } from '@pachinko/chain'
import { ONCHAIN, type OnchainSetup } from '../onchain/deployment'
import { getDAppKit, type AppDAppKit } from '../onchain/dappKit'
import { betProblem } from '../onchain/bet'
import { settlement, type Settlement } from '../onchain/settlement'
import { useBetLimit, type BetLimit } from './useBetLimit'
import { BET_MIST, stageOf, useOnchainRound, type OnchainStage } from './useOnchainRound'

/** Stages in which a new round may start. */
const IDLE: readonly OnchainStage[] = ['idle', 'final', 'refunded', 'error']

type OnSeed = (seedHex: string, roundId: bigint) => Promise<string | null>
type OnClaim = (seedHex: string, roundId: bigint, outcomes: readonly number[]) => void

export type PlayRound = ReturnType<typeof useOnchainRound> & {
  readonly name: string
  readonly deployment: Deployment
  readonly dAppKit: AppDAppKit
  /** Connected wallet address, or null. */
  readonly account: string | null
  readonly stage: OnchainStage
  /** A round is in flight (no new bet until it settles). */
  readonly busy: boolean
  readonly bondMist: bigint
  /** What the finished round did to the connected wallet (null until final or refunded). */
  readonly settlement: Settlement | null
  /** The bet the player picked for the next round (null while the custom amount isn't a number). */
  readonly bet: bigint | null
  readonly setBet: (bet: bigint | null) => void
  /** What the house treasury can cover. */
  readonly betLimit: BetLimit
  /** Why the picked bet can't be played (null = fine). */
  readonly betProblem: string | null
  /** The bet shown for the current round: its own once placed, else the picked one. */
  readonly roundBetMist: bigint
  /** Plays a round with the picked bet (no-op while `betProblem`). */
  readonly playBet: () => void
}

function useOnchainPlay(onSeed: OnSeed, onClaim: OnClaim): PlayRound | null {
  // Only installed when ONCHAIN.enabled (see usePlayRound below).
  const { name, deployment } = ONCHAIN as Extract<OnchainSetup, { enabled: true }>
  const dAppKit = getDAppKit()
  const account = useCurrentAccount({ dAppKit })?.address ?? null
  const round = useOnchainRound(deployment, dAppKit, onSeed)
  const { seedHex, roundId, submittedOutcomes } = round.state
  // Pass the operator's claim on to the board's result once it is on-chain.
  useEffect(() => {
    if (seedHex && roundId !== null && submittedOutcomes) onClaim(seedHex, roundId, submittedOutcomes)
  }, [seedHex, roundId, submittedOutcomes, onClaim])

  const stage = stageOf(round.state)
  const bondMist = BigInt(deployment.house.challengerBondMist)
  const [bet, setBet] = useState<bigint | null>(BET_MIST)
  // Re-read the limit whenever a round settles (its payout changed the treasury).
  const betLimit = useBetLimit(dAppKit.getClient(), deployment, stage === 'final' ? round.state.roundObjectId : null)
  const problem = betLimit.loading ? null : betProblem(bet, betLimit.max)
  const roundBetMist = round.state.betMist ?? bet ?? BET_MIST
  const { play } = round
  const playBet = useCallback(() => {
    if (bet !== null && problem === null) void play(bet)
  }, [bet, problem, play])
  return {
    ...round,
    name,
    deployment,
    dAppKit,
    account,
    stage,
    busy: !IDLE.includes(stage),
    bondMist,
    settlement: settlement(round.state, account, roundBetMist, bondMist),
    bet,
    setBet,
    betLimit,
    betProblem: problem,
    roundBetMist,
    playBet,
  }
}

function useNoPlay(): PlayRound | null {
  return null
}

export const usePlayRound: (onSeed: OnSeed, onClaim: OnClaim) => PlayRound | null = ONCHAIN.enabled
  ? useOnchainPlay
  : useNoPlay
