/**
 * The House's payout table as the board shows it: a multiplier and a tier (小 / 中 / 大) per pocket.
 * Display only: the contract pays from its own `multipliers_bps`; this mirrors the deployment's copy.
 */
import type { MachineConfig } from '@pachinko/physics'

/** Basis points: 10 000 = 1×. Same unit as the contract's `multipliers_bps`. */
export const BPS = 10_000

export type Tier = 'small' | 'medium' | 'large'

export const TIER_KANJI: Readonly<Record<Tier, string>> = { small: '小', medium: '中', large: '大' }

/** Multiplier and bet used to estimate winnings on the board. */
export interface PayTable {
  /** Payout per pocket in basis points, one per pocket. */
  readonly multipliersBps: readonly number[]
  /** Bet per round in MIST. */
  readonly betMist: bigint
}

/** ≥ 5× is a jackpot pocket (大), ≥ 1× pays back at least the stake (中), below that is 小. */
export function tierOf(bps: number): Tier {
  if (bps >= 5 * BPS) return 'large'
  if (bps >= BPS) return 'medium'
  return 'small'
}

/** `×1`, `×0.5`, `×10`: at most two decimals, no trailing zeros. */
export function formatMultiplier(bps: number): string {
  return `×${Number((bps / BPS).toFixed(2))}`
}

/**
 * The pay table for `config` from a deployment's multipliers (decimal strings, as in the deployment file),
 * or null when there are none or they don't match the board's pocket count.
 */
export function payTableFor(
  config: MachineConfig,
  multipliersBps: readonly string[] | undefined,
  betMist: bigint,
): PayTable | null {
  if (!multipliersBps || multipliersBps.length !== config.pockets.length) return null
  const values = multipliersBps.map(Number)
  if (values.some((v) => !Number.isSafeInteger(v) || v < 0)) return null
  return { multipliersBps: values, betMist }
}

/** Tier per pocket; every pocket is 中 when there is no pay table. */
export function pocketTiers(config: MachineConfig, payTable: PayTable | null): readonly Tier[] {
  return config.pockets.map((p) => (payTable ? tierOf(payTable.multipliersBps[p.id]) : 'medium'))
}
