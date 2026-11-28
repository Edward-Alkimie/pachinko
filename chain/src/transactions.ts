/**
 * Unsigned transactions for every contract call (docs/SPEC.md §7). Callers sign them with a
 * keypair (scripts, operator) or a wallet (frontend). Coins for bets and bonds are split from gas.
 */
import { Transaction } from '@mysten/sui/transactions'
import { fromHex } from '@mysten/sui/utils'
import { toOnchainBalls, type OnchainBall } from './balls'
import type { Deployment, HouseSettings } from './deployment'

/** Admin: give `operator` an OperatorCap, build the pay rules (`scoring::new_rules`) and create + share the House. */
export function setUpHouseTx(
  packageId: string,
  adminCapId: string,
  operator: string,
  house: HouseSettings,
): Transaction {
  const tx = new Transaction()
  tx.moveCall({
    target: `${packageId}::verification::issue_operator_cap`,
    arguments: [tx.object(adminCapId), tx.pure.address(operator)],
  })
  const r = house.rules
  const [rules] = tx.moveCall({
    target: `${packageId}::scoring::new_rules`,
    arguments: [
      tx.pure.u8(Number(r.hoardPocket)),
      tx.pure.u64(r.hitsForStorm),
      tx.pure.u64(r.stormMarbles),
      tx.pure.u64(r.calmHoardBps),
      tx.pure.vector('u64', r.stormPocketBps.map(BigInt)),
      tx.pure.u64(r.bonusPointBps),
      tx.pure.u64(r.twinDragonsBps),
      tx.pure.u64(r.mirrorBps),
      tx.pure.u64(r.wingsBps),
      tx.pure.u64(r.staircaseBps),
      tx.pure.u64(r.fullMoonBps),
      tx.pure.u64(r.jackpotBps),
    ],
  })
  tx.moveCall({
    target: `${packageId}::verification::create_house`,
    arguments: [
      tx.object(adminCapId),
      rules,
      tx.pure.u64(house.ballsPerRound),
      tx.pure.u64(house.operatorBondMist),
      tx.pure.u64(house.challengerBondMist),
      tx.pure.u64(house.challengeWindowMs),
      tx.pure.u64(house.verifierStakeMist),
      tx.pure.u64(house.voteWindowMs),
    ],
  })
  return tx
}

/** Anyone: add `amountMist` to the House treasury. */
export function fundHouseTx(packageId: string, houseId: string, amountMist: bigint): Transaction {
  const tx = new Transaction()
  const [funds] = tx.splitCoins(tx.gas, [amountMist])
  tx.moveCall({
    target: `${packageId}::verification::fund_house`,
    arguments: [tx.object(houseId), funds],
  })
  return tx
}

/** Player: lock `betMist` in a new Round (starts its take window). */
export function createRoundTx(d: Deployment, betMist: bigint): Transaction {
  const tx = new Transaction()
  const [bet] = tx.splitCoins(tx.gas, [betMist])
  tx.moveCall({
    target: `${d.packageId}::round::create_round`,
    arguments: [tx.object(d.gameId), bet, tx.object.clock()],
  })
  return tx
}

/**
 * Operator: take the round for the House, locking the operator bond, which draws the seed with
 * sui::random and starts the submit window (docs/CONTRACTS.md §11.4).
 */
export function takeRoundTx(d: Deployment, roundObjectId: string): Transaction {
  const tx = new Transaction()
  const [bond] = tx.splitCoins(tx.gas, [BigInt(d.house.operatorBondMist)])
  tx.moveCall({
    target: `${d.packageId}::verification::take_round`,
    arguments: [
      tx.object(d.operatorCapId),
      tx.object(roundObjectId),
      tx.object(d.houseId),
      bond,
      tx.object.random(),
      tx.object.clock(),
    ],
  })
  return tx
}

/**
 * Anyone: the operator took the round but sent no result by the submit deadline. The player gets
 * the bet + 90 % of the operator bond; the sender of this transaction gets 10 %.
 */
export function refundUnsubmittedTx(d: Deployment, roundObjectId: string): Transaction {
  const tx = new Transaction()
  tx.moveCall({
    target: `${d.packageId}::verification::refund_unsubmitted`,
    arguments: [tx.object(roundObjectId), tx.object.clock()],
  })
  return tx
}

/** Anyone: no operator took the round by its take deadline; the bet goes back to the player. */
export function reclaimUntakenTx(d: Deployment, roundObjectId: string): Transaction {
  const tx = new Transaction()
  tx.moveCall({
    target: `${d.packageId}::round::reclaim_untaken`,
    arguments: [tx.object(roundObjectId), tx.object.clock()],
  })
  return tx
}

/** Operator: post the ball records (physics `BallRecord`s) + result hash (hex); the bond was locked at take. */
export function submitResultTx(
  d: Deployment,
  roundObjectId: string,
  balls: readonly OnchainBall[],
  resultHashHex: string,
): Transaction {
  const tx = new Transaction()
  tx.moveCall({
    target: `${d.packageId}::verification::submit_result`,
    arguments: [
      tx.object(d.operatorCapId),
      tx.object(roundObjectId),
      tx.object(d.houseId),
      tx.pure.vector('u8', Array.from(toOnchainBalls(balls))),
      tx.pure.vector('u8', fromHex(resultHashHex)),
      tx.object.clock(),
    ],
  })
  return tx
}

/** Anyone: dispute the submitted result with the challenger bond, before the deadline. */
export function challengeTx(d: Deployment, roundObjectId: string): Transaction {
  const tx = new Transaction()
  const [bond] = tx.splitCoins(tx.gas, [BigInt(d.house.challengerBondMist)])
  tx.moveCall({
    target: `${d.packageId}::verification::challenge`,
    arguments: [tx.object(roundObjectId), tx.object(d.houseId), bond, tx.object.clock()],
  })
  return tx
}

/** Anyone: draw the challenged round's committee with sui::random (its own transaction). */
export function selectCommitteeTx(d: Deployment, roundObjectId: string): Transaction {
  const tx = new Transaction()
  tx.moveCall({
    target: `${d.packageId}::verification::select_committee`,
    arguments: [tx.object(roundObjectId), tx.object(d.houseId), tx.object.random(), tx.object.clock()],
  })
  return tx
}

/** Drawn verifier: vote the ball records it computed. */
export function voteTx(d: Deployment, roundObjectId: string, balls: readonly OnchainBall[]): Transaction {
  const tx = new Transaction()
  tx.moveCall({
    target: `${d.packageId}::verification::vote`,
    arguments: [
      tx.object(roundObjectId),
      tx.object(d.houseId),
      tx.pure.vector('u8', Array.from(toOnchainBalls(balls))),
      tx.object.clock(),
    ],
  })
  return tx
}

/** Admin fallback, after the vote deadline: settle a challenged round with the correct ball records. */
export function resolveByAdminTx(
  d: Deployment,
  roundObjectId: string,
  correctBalls: readonly OnchainBall[],
): Transaction {
  const tx = new Transaction()
  tx.moveCall({
    target: `${d.packageId}::verification::resolve_by_admin`,
    arguments: [
      tx.object(d.adminCapId),
      tx.object(roundObjectId),
      tx.object(d.houseId),
      tx.pure.vector('u8', Array.from(toOnchainBalls(correctBalls))),
      tx.object.clock(),
    ],
  })
  return tx
}

/** Verifier: join the House's pool with the exact verifier stake. */
export function joinPoolTx(d: Deployment): Transaction {
  const tx = new Transaction()
  const [stake] = tx.splitCoins(tx.gas, [BigInt(d.house.verifierStakeMist)])
  tx.moveCall({
    target: `${d.packageId}::verification::join_pool`,
    arguments: [tx.object(d.houseId), stake],
  })
  return tx
}

/** Verifier: leave the pool; the returned stake goes to `recipient` (the verifier). */
export function leavePoolTx(d: Deployment, recipient: string): Transaction {
  const tx = new Transaction()
  const [stake] = tx.moveCall({
    target: `${d.packageId}::verification::leave_pool`,
    arguments: [tx.object(d.houseId)],
  })
  tx.transferObjects([stake], recipient)
  return tx
}

/** Anyone: after the window, pay the player and return the operator bond. */
export function finalizeTx(d: Deployment, roundObjectId: string): Transaction {
  const tx = new Transaction()
  tx.moveCall({
    target: `${d.packageId}::verification::finalize`,
    arguments: [tx.object(roundObjectId), tx.object(d.houseId), tx.object.clock()],
  })
  return tx
}
