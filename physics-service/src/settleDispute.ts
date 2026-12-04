/**
 * The transaction that settles a challenged round its committee has decided (`settle_dispute`): sent by
 * the operator, or by a verifier if the operator has not by the vote deadline. docs/CONTRACTS.md §11.
 */
import type { ClientWithCoreApi } from '@mysten/sui/client'
import type { Transaction } from '@mysten/sui/transactions'
import { toHex } from '@mysten/sui/utils'
import { decidedHash, fetchSubmission, settleDisputeTx, type Deployment, type DisputeView, type RoundView } from '@pachinko/chain'
import { runRound, type MachineConfig } from '@pachinko/physics'

/**
 * The contract keeps only the winning hash, so this finds its outcomes: the operator's own result when
 * the committee upheld it, else the replay of the seed.
 */
export async function settleDecidedTx(
  client: ClientWithCoreApi,
  deployment: Deployment,
  config: MachineConfig,
  round: RoundView,
  dispute: DisputeView,
): Promise<Transaction> {
  const decided = decidedHash(dispute.votes)
  if (!decided || !round.seed) throw new Error(`round ${round.roundId} is not decided yet`)
  const hash = toHex(decided)
  const submission = await fetchSubmission(client, deployment, round.objectId)
  if (toHex(submission.resultHash) === hash) return settleDisputeTx(deployment, round.objectId, submission.outcomes)
  const replay = runRound(round.seed, round.roundId, config)
  if (replay.resultHash === hash) return settleDisputeTx(deployment, round.objectId, replay.outcomes)
  throw new Error(`the committee decided ${hash}, which is neither the operator's result nor the replay (its outcomes are in the vote transactions)`)
}
