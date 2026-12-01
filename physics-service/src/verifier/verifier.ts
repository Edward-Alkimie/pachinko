/**
 * Verifier loop (step 2 of docs/CONTRACTS.md §1, "resolve", by the committee): finds challenged
 * rounds from `Challenged` events, draws the committee if nobody has, and, for each of its keys
 * that was drawn, re-runs the round and votes the outcomes. The second matching vote settles the
 * round on-chain. One transaction at a time, so a key never competes with itself for gas.
 *
 * For the demo one process runs several verifier keys; in a real pool each verifier runs its own.
 * Demo only: `cheater` names one of the keys that votes a wrong result (`./cheat.ts`). It votes first,
 * so it has voted when the honest quorum settles the round, and the contract slashes it.
 */
import type { ClientWithCoreApi } from '@mysten/sui/client'
import type { Signer } from '@mysten/sui/cryptography'
import type { Transaction } from '@mysten/sui/transactions'
import {
  Challenged,
  RoundStatus,
  TESTNET_EXPLORER_TX,
  eventType,
  fetchDispute,
  fetchRound,
  fetchSubmission,
  selectCommitteeTx,
  signAndExecute,
  voteTx,
  type Deployment,
  type RoundView,
} from '@pachinko/chain'
import { runRound, type MachineConfig } from '@pachinko/physics'
import { RETRY_AFTER_MS } from '../operator/operator'
import { createRoundFeed } from '../operator/roundFeed'
import { lyingOutcomes } from './cheat'
import { verifierAction } from './nextVote'

export interface VerifierDeps {
  readonly client: ClientWithCoreApi
  readonly signers: readonly Signer[]
  readonly deployment: Deployment
  readonly config: MachineConfig
  readonly log: (line: string) => void
  /** Demo only: the address of the key that votes a wrong result (it must be one of `signers`). */
  readonly cheater?: string
}

export function createVerifier({ client, signers, deployment, config, log, cheater }: VerifierDeps) {
  const isCheater = (signer: Signer) => cheater !== undefined && signer.toSuiAddress() === cheater
  /** Challenged rounds still open for this node: object id → earliest time to look again. */
  const rounds = new Map<string, number>()
  const feed = createRoundFeed(client, deployment.packageId, 'Challenged', Challenged)
  const resolvedType = eventType(deployment.packageId, 'Resolved')

  async function run(round: RoundView, signer: Signer, label: string, tx: Transaction) {
    const executed = await signAndExecute(client, signer, tx)
    log(`round ${round.roundId} ${label.padEnd(8)} ${short(signer.toSuiAddress())}  ${TESTNET_EXPLORER_TX}/${executed.digest}`)
    return executed
  }

  /** Reads the round and does the next step for each key. Returns true when no key has anything left. */
  async function advance(objectId: string): Promise<boolean> {
    const round = await fetchRound(client, objectId)
    const dispute = round.status === RoundStatus.Challenged ? await fetchDispute(client, deployment, objectId) : null
    const actions = signers.map((signer) => ({
      signer,
      action: verifierAction(round, dispute, signer.toSuiAddress(), Date.now(), config.version),
    }))
    const drawer = actions.find((a) => a.action.kind === 'select')
    if (drawer) {
      // One draw per round; the next tick reads the committee it drew.
      await run(round, drawer.signer, 'draw', selectCommitteeTx(deployment, objectId))
      return false
    }
    // The cheater (if drawn) votes first: a vote cast after the deciding one is never counted or slashed.
    const voters = actions
      .filter((a) => a.action.kind === 'vote')
      .sort((a, b) => Number(isCheater(b.signer)) - Number(isCheater(a.signer)))
    if (voters.length > 0) {
      if (!round.seed) throw new Error(`round ${round.roundId} is CHALLENGED but has no seed`)
      const { outcomes } = runRound(round.seed, round.roundId, config)
      const lie = voters.some((v) => isCheater(v.signer))
        ? lyingOutcomes(outcomes, (await fetchSubmission(client, deployment, objectId)).outcomes)
        : null
      for (const { signer } of voters) {
        const lying = lie !== null && isCheater(signer)
        const vote = lying ? lie : outcomes
        const executed = await run(round, signer, lying ? 'LIE vote' : 'vote', voteTx(deployment, objectId, vote))
        // The vote that reached the quorum settled the round: the remaining keys have nothing to vote on.
        if (executed.events.some((e) => e.eventType === resolvedType)) return true
      }
    }
    return voters.length === 0
  }

  return {
    async tick() {
      for (const objectId of await feed.next()) if (!rounds.has(objectId)) rounds.set(objectId, 0)
      for (const [objectId, dueAt] of rounds) {
        if (Date.now() < dueAt) continue
        try {
          if (await advance(objectId)) rounds.delete(objectId)
        } catch (error) {
          log(`round ${objectId}: ${error instanceof Error ? error.message : error} (retrying later)`)
          rounds.set(objectId, Date.now() + RETRY_AFTER_MS)
        }
      }
    },
  }
}

function short(address: string): string {
  return `${address.slice(0, 6)}…${address.slice(-4)}`
}
