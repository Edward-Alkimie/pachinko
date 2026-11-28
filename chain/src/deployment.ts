/**
 * Ids and House settings of one deployment of `contracts/pachinko`. All ids are public.
 * u64 amounts are decimal strings so the shape round-trips through JSON.
 * Each teammate has their own: `deployments/<name>.json` (read and written by `./node.ts`).
 */

/**
 * The House's Lantern Falls pay table and storm settings (`scoring::PayRules`): wins in basis
 * points of one ball's stake (10 000 = 1×). The values from Godot: physics `payRulesFor`.
 */
export interface PayRulesSettings {
  readonly hoardPocket: string
  /** HOARD landings (lanterns) that start a storm. */
  readonly hitsForStorm: string
  /** Landings a storm lasts. */
  readonly stormMarbles: string
  readonly calmHoardBps: string
  /** One value per pocket; its length is the number of pockets. */
  readonly stormPocketBps: readonly string[]
  readonly bonusPointBps: string
  readonly twinDragonsBps: string
  readonly mirrorBps: string
  readonly wingsBps: string
  readonly staircaseBps: string
  readonly fullMoonBps: string
  readonly jackpotBps: string
}

/** `PayRulesSettings` as numbers, in the shape of physics `PayRules` (fixed jackpot). */
export interface HousePayRules {
  readonly storm: { readonly hoardPocket: number; readonly hitsForStorm: number; readonly stormMarbles: number }
  readonly calmHoardBps: number
  readonly stormPocketBps: readonly number[]
  readonly bonusPointBps: number
  readonly patternBps: {
    readonly twinDragons: number
    readonly mirror: number
    readonly wings: number
    readonly staircase: number
    readonly fullMoon: number
  }
  readonly jackpot: { readonly mode: 'fixed'; readonly bps: number }
}

export interface HouseSettings {
  readonly rules: PayRulesSettings
  readonly ballsPerRound: string
  readonly operatorBondMist: string
  readonly challengerBondMist: string
  readonly challengeWindowMs: string
  /** Exact stake a verifier posts to join the pool. */
  readonly verifierStakeMist: string
  /** How long the committee has to vote after a challenge. */
  readonly voteWindowMs: string
}

export interface Deployment {
  readonly network: 'testnet'
  readonly packageId: string
  readonly gameId: string
  readonly houseId: string
  readonly adminCapId: string
  readonly operatorCapId: string
  readonly house: HouseSettings
}

/** Public testnet full node (gRPC; works from Node and, via gRPC-web, the browser). */
export const TESTNET_GRPC_URL = 'https://fullnode.testnet.sui.io:443'
/** Explorer page of a transaction: `${TESTNET_EXPLORER_TX}/<digest>`. */
export const TESTNET_EXPLORER_TX = 'https://suiscan.xyz/testnet/tx'
/** Explorer page of an object: `${TESTNET_EXPLORER_OBJECT}/<id>`. */
export const TESTNET_EXPLORER_OBJECT = 'https://suiscan.xyz/testnet/object'
/** Explorer page of an address (balance, transactions): `${TESTNET_EXPLORER_ACCOUNT}/<address>`. */
export const TESTNET_EXPLORER_ACCOUNT = 'https://suiscan.xyz/testnet/account'

/** The House's pay rules as numbers, for scoring a round as the contract does (physics `createScorer`). */
export function payRulesOf(r: PayRulesSettings): HousePayRules {
  return {
    storm: { hoardPocket: Number(r.hoardPocket), hitsForStorm: Number(r.hitsForStorm), stormMarbles: Number(r.stormMarbles) },
    calmHoardBps: Number(r.calmHoardBps),
    stormPocketBps: r.stormPocketBps.map(Number),
    bonusPointBps: Number(r.bonusPointBps),
    patternBps: {
      twinDragons: Number(r.twinDragonsBps),
      mirror: Number(r.mirrorBps),
      wings: Number(r.wingsBps),
      staircase: Number(r.staircaseBps),
      fullMoon: Number(r.fullMoonBps),
    },
    jackpot: { mode: 'fixed', bps: Number(r.jackpotBps) },
  }
}

/** Physics `PayRules` (fixed jackpot) → the settings `setUpHouseTx` sends. */
export function payRulesSettings(r: HousePayRules): PayRulesSettings {
  const s = (n: number) => String(n)
  return {
    hoardPocket: s(r.storm.hoardPocket),
    hitsForStorm: s(r.storm.hitsForStorm),
    stormMarbles: s(r.storm.stormMarbles),
    calmHoardBps: s(r.calmHoardBps),
    stormPocketBps: r.stormPocketBps.map(s),
    bonusPointBps: s(r.bonusPointBps),
    twinDragonsBps: s(r.patternBps.twinDragons),
    mirrorBps: s(r.patternBps.mirror),
    wingsBps: s(r.patternBps.wings),
    staircaseBps: s(r.patternBps.staircase),
    fullMoonBps: s(r.patternBps.fullMoon),
    jackpotBps: s(r.jackpot.bps),
  }
}

const OBJECT_ID = /^0x[0-9a-f]{64}$/
const DECIMAL = /^\d+$/

/** Checks a deployment read from JSON, so a hand-edited or stale file fails loudly. */
export function parseDeployment(value: unknown): Deployment {
  const d = value as Deployment
  const ids = [d?.packageId, d?.gameId, d?.houseId, d?.adminCapId, d?.operatorCapId]
  const amounts = [
    d?.house?.ballsPerRound,
    d?.house?.operatorBondMist,
    d?.house?.challengerBondMist,
    d?.house?.challengeWindowMs,
    d?.house?.verifierStakeMist,
    d?.house?.voteWindowMs,
  ]
  const r = d?.house?.rules
  const rules = [
    r?.hoardPocket,
    r?.hitsForStorm,
    r?.stormMarbles,
    r?.calmHoardBps,
    r?.bonusPointBps,
    r?.twinDragonsBps,
    r?.mirrorBps,
    r?.wingsBps,
    r?.staircaseBps,
    r?.fullMoonBps,
    r?.jackpotBps,
    ...(r?.stormPocketBps ?? []),
  ]
  if (d?.network !== 'testnet') throw new Error('deployment: network must be "testnet"')
  if (!ids.every((id) => typeof id === 'string' && OBJECT_ID.test(id))) {
    throw new Error('deployment: every id must be a 0x-prefixed 32-byte hex object id')
  }
  if (!amounts.every((a) => typeof a === 'string' && DECIMAL.test(a))) {
    throw new Error('deployment: house settings must be decimal strings')
  }
  if (!r?.stormPocketBps?.length || !rules.every((a) => typeof a === 'string' && DECIMAL.test(a))) {
    throw new Error('deployment: house.rules must hold the Lantern Falls pay table as decimal strings (redeploy: npm run deploy:testnet)')
  }
  return d
}

/** Deployment names are file names: lowercase letters, digits and dashes (e.g. `kiana`). */
export const DEPLOYMENT_NAME = /^[a-z0-9-]+$/
