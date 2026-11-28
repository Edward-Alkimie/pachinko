/**
 * Operator loop: finds rounds from `RoundCreated` events and moves each one forward with
 * `nextAction` (one transaction per round per tick). Rounds are handled one at a time, so the
 * operator's transactions never compete for its gas coin. A failed step is retried later.
 *
 * Flow per round: take (bond locked, seed drawn) → runRoundV2(seed, round_id) → submit the ball records
 * → finalize
 * after the window.
 * Contract: docs/SPEC.md §7. Plan: docs/CONTRACTS.md §10.
 */
import type { ClientWithCoreApi } from '@mysten/sui/client'
import type { Signer } from '@mysten/sui/cryptography'
import type { Transaction } from '@mysten/sui/transactions'
import {
  RoundCreated,
  RoundStatus,
  TESTNET_EXPLORER_TX,
  fetchRound,
  fetchSubmission,
  finalizeTx,
  signAndExecute,
  submitResultTx,
  takeRoundTx,
  type Deployment,
  type RoundView,
} from '@pachinko/chain'
import { hashRoundResultV2, runRoundV2, type MachineConfigV2 } from '@pachinko/physics'
import { forgeBalls, type Cheat } from './cheat'
import { nextAction } from './nextAction'
import { createRoundFeed } from './roundFeed'

/** Wait before retrying a round whose last step failed. */
export const RETRY_AFTER_MS = 30_000

export interface OperatorDeps {
  readonly client: ClientWithCoreApi
  readonly signer: Signer
  readonly deployment: Deployment
  /** The physics this operator runs (Lantern Falls); it only takes rounds of this version. */
  readonly config: MachineConfigV2
  /** Demo only: submit a forged result instead of the physics result (`null` = honest). */
  readonly cheat: Cheat | null
  readonly log: (line: string) => void
}

export interface Operator {
  /** Picks up new rounds, then advances every round that is due. */
  tick(): Promise<void>
}

export function createOperator({ client, signer, deployment, config, cheat, log }: OperatorDeps): Operator {
  /** Rounds still in progress: object id → earliest time to look at it again. */
  const rounds = new Map<string, number>()
  const feed = createRoundFeed(client, deployment.packageId, 'RoundCreated', RoundCreated)

  async function run(round: RoundView, label: string, tx: Transaction) {
    const { digest } = await signAndExecute(client, signer, tx)
    log(`round ${round.roundId} ${label.padEnd(8)} ${TESTNET_EXPLORER_TX}/${digest}`)
  }

  /** A forged result for `cheat`, with the hash that matches it (so the on-chain check passes). */
  function forged(seed: Uint8Array, roundId: bigint, cheat: Cheat) {
    const balls = forgeBalls(cheat, runRoundV2(seed, roundId, config).balls)
    return { balls, resultHash: hashRoundResultV2({ version: config.version, seed, roundId, balls }) }
  }

  /** Reads the round and does its next step. */
  async function advance(objectId: string) {
    const round = await fetchRound(client, objectId)
    const deadlineMs =
      round.status === RoundStatus.Submitted
        ? (await fetchSubmission(client, deployment, objectId)).deadlineMs
        : null
    const action = nextAction(round, deadlineMs, Date.now(), config.version)

    switch (action.kind) {
      case 'take':
        return run(round, 'take', takeRoundTx(deployment, objectId))
      case 'submit': {
        if (!round.seed) throw new Error(`round ${round.roundId} is SEEDED but has no seed`)
        const { balls, resultHash } = cheat
          ? forged(round.seed, round.roundId, cheat)
          : runRoundV2(round.seed, round.roundId, config)
        const label = cheat ? `submit (forged: ${cheat})` : 'submit'
        return run(round, label, submitResultTx(deployment, objectId, balls, resultHash))
      }
      case 'wait':
        rounds.set(objectId, action.untilMs)
        return
      case 'finalize':
        return run(round, 'finalize', finalizeTx(deployment, objectId))
      case 'drop':
        rounds.delete(objectId)
        log(`round ${round.roundId} done: ${action.reason}`)
    }
  }

  return {
    async tick() {
      for (const objectId of await feed.next()) if (!rounds.has(objectId)) rounds.set(objectId, 0)
      for (const [objectId, dueAt] of rounds) {
        if (Date.now() < dueAt) continue
        try {
          await advance(objectId)
        } catch (error) {
          log(`round ${objectId}: ${error instanceof Error ? error.message : error} (retrying later)`)
          rounds.set(objectId, Date.now() + RETRY_AFTER_MS)
        }
      }
    },
  }
}
