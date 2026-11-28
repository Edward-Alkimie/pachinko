import { fromBase64 } from '@mysten/sui/utils'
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
  setUpHouseTx,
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
    rules: {
      hoardPocket: '3',
      hitsForStorm: '4',
      stormMarbles: '20',
      calmHoardBps: '60000',
      stormPocketBps: ['20000', '30000', '50000', '100000', '50000', '30000', '20000'],
      bonusPointBps: '5000',
      twinDragonsBps: '100000',
      mirrorBps: '100000',
      wingsBps: '120000',
      staircaseBps: '150000',
      fullMoonBps: '200000',
      jackpotBps: '5000000',
    },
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

const LOST = { pocket: -1, bonus: 0, flags: 0, landedTick: 0xffffffff }
const LANDED = { pocket: 3, bonus: 1, flags: 1, landedTick: 100 }

/** The pure bytes argument of the transaction's last move call that is `bytes` long. */
function pureBytes(tx: ReturnType<typeof createRoundTx>, length: number): number[] | undefined {
  return tx
    .getData()
    .inputs.flatMap((i) => (i.Pure ? [Array.from(fromBase64(i.Pure.bytes))] : []))
    .find((b) => b[0] === length && b.length === length + 1)
    ?.slice(1)
}

describe('transaction builders', () => {
  it('call the matching contract functions', () => {
    const pkg = '0x0000000000000000000000000000000000000000000000000000000000000001'
    expect(moveCallTargets(createRoundTx(D, 5n))).toEqual([`${pkg}::round::create_round`])
    expect(moveCallTargets(takeRoundTx(D, '0x9'))).toEqual([`${pkg}::verification::take_round`])
    expect(moveCallTargets(submitResultTx(D, '0x9', [LOST, LANDED], 'ab'))).toEqual([
      `${pkg}::verification::submit_result`,
    ])
    expect(moveCallTargets(finalizeTx(D, '0x9'))).toEqual([`${pkg}::verification::finalize`])
    expect(moveCallTargets(refundUnsubmittedTx(D, '0x9'))).toEqual([`${pkg}::verification::refund_unsubmitted`])
    expect(moveCallTargets(reclaimUntakenTx(D, '0x9'))).toEqual([`${pkg}::round::reclaim_untaken`])
    expect(moveCallTargets(challengeTx(D, '0x9'))).toEqual([`${pkg}::verification::challenge`])
    expect(moveCallTargets(selectCommitteeTx(D, '0x9'))).toEqual([`${pkg}::verification::select_committee`])
    expect(moveCallTargets(voteTx(D, '0x9', [LANDED, LOST]))).toEqual([`${pkg}::verification::vote`])
    expect(moveCallTargets(resolveByAdminTx(D, '0x9', [LANDED, LOST]))).toEqual([`${pkg}::verification::resolve_by_admin`])
    expect(moveCallTargets(joinPoolTx(D))).toEqual([`${pkg}::verification::join_pool`])
    expect(moveCallTargets(leavePoolTx(D, '0x7'))).toEqual([`${pkg}::verification::leave_pool`])
  })

  it('locks the operator bond when the round is taken, not when the result is submitted', () => {
    expect(splitAmounts(takeRoundTx(D, '0x9'))).toBe(1)
    expect(splitAmounts(submitResultTx(D, '0x9', [LOST, LANDED], 'ab'))).toBe(0)
  })

  it('sends each ball as its 7-byte record', () => {
    expect(pureBytes(submitResultTx(D, '0x9', [LOST, LANDED], 'ab'), 14)).toEqual([
      0xff, 0, 0, 0xff, 0xff, 0xff, 0xff, 3, 1, 1, 0, 0, 0, 100,
    ])
  })

  it('creates the House from the pay rules built in the same transaction', () => {
    const tx = setUpHouseTx('0x1', '0x4', '0x6', D.house)
    expect(moveCallTargets(tx).map((t) => t.split('::').slice(1).join('::'))).toEqual([
      'verification::issue_operator_cap',
      'scoring::new_rules',
      'verification::create_house',
    ])
  })
})
