import { describe, expect, it } from 'vitest'
import type { Deployment } from '../src/deployment'
import {
  challengeTx,
  createRoundTx,
  finalizeTx,
  joinPoolTx,
  leavePoolTx,
  reclaimUntakenTx,
  refundUnsubmittedTx,
  resolveByAdminTx,
  selectCommitteeTx,
  submitResultTx,
  takeRoundTx,
  voteTx,
} from '../src/transactions'

const D: Deployment = {
  network: 'testnet',
  packageId: '0x1',
  gameId: '0x2',
  houseId: '0x3',
  adminCapId: '0x4',
  operatorCapId: '0x5',
  house: {
    multipliersBps: ['10000'],
    ballsPerRound: '100',
    operatorBondMist: '10',
    challengerBondMist: '10',
    challengeWindowMs: '30000',
    verifierStakeMist: '20',
    voteWindowMs: '60000',
  },
}

/** How many coins the transaction splits from gas (the bet or a bond). */
function splitAmounts(tx: ReturnType<typeof createRoundTx>): number {
  return tx.getData().commands.filter((c) => c.SplitCoins).length
}

function moveCallTargets(tx: ReturnType<typeof createRoundTx>): string[] {
  return tx
    .getData()
    .commands.flatMap((c) => (c.MoveCall ? [`${c.MoveCall.package}::${c.MoveCall.module}::${c.MoveCall.function}`] : []))
}

describe('transaction builders', () => {
  it('call the matching contract functions', () => {
    const pkg = '0x0000000000000000000000000000000000000000000000000000000000000001'
    expect(moveCallTargets(createRoundTx(D, 5n))).toEqual([`${pkg}::round::create_round`])
    expect(moveCallTargets(takeRoundTx(D, '0x9'))).toEqual([`${pkg}::verification::take_round`])
    expect(moveCallTargets(submitResultTx(D, '0x9', [-1, 0], 'ab'))).toEqual([
      `${pkg}::verification::submit_result`,
    ])
    expect(moveCallTargets(finalizeTx(D, '0x9'))).toEqual([`${pkg}::verification::finalize`])
    expect(moveCallTargets(refundUnsubmittedTx(D, '0x9'))).toEqual([`${pkg}::verification::refund_unsubmitted`])
    expect(moveCallTargets(reclaimUntakenTx(D, '0x9'))).toEqual([`${pkg}::round::reclaim_untaken`])
    expect(moveCallTargets(challengeTx(D, '0x9'))).toEqual([`${pkg}::verification::challenge`])
    expect(moveCallTargets(selectCommitteeTx(D, '0x9'))).toEqual([`${pkg}::verification::select_committee`])
    expect(moveCallTargets(voteTx(D, '0x9', [0, -1]))).toEqual([`${pkg}::verification::vote`])
    expect(moveCallTargets(resolveByAdminTx(D, '0x9', [0, -1]))).toEqual([`${pkg}::verification::resolve_by_admin`])
    expect(moveCallTargets(joinPoolTx(D))).toEqual([`${pkg}::verification::join_pool`])
    expect(moveCallTargets(leavePoolTx(D, '0x7'))).toEqual([`${pkg}::verification::leave_pool`])
  })

  it('locks the operator bond when the round is taken, not when the result is submitted', () => {
    expect(splitAmounts(takeRoundTx(D, '0x9'))).toBe(1)
    expect(splitAmounts(submitResultTx(D, '0x9', [-1, 0], 'ab'))).toBe(0)
  })
})
