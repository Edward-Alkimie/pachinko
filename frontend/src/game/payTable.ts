/**
 * The House's payout table as the board shows it: a multiplier and a tier (小 / 中 / 大) per pocket, and the
 * round's 3 active pockets (docs/SPEC.md §8): only balls in those pay.
 * Display only: the contract pays from its own `multipliers_bps`; this mirrors the deployment's copy.
 */
import { activePockets, parseSeed, type MachineConfig } from '@pachinko/physics'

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

/**
 * Label per pocket, or null without a pay table (pocket numbers instead). Only active pockets pay, so during
 * a round they show their multiplier and the rest `×0`; before a round nothing is chosen yet: `?`.
 */
export function pocketLabels(
  config: MachineConfig,
  payTable: PayTable | null,
  active: readonly number[] | null,
): readonly string[] | null {
  if (!payTable) return null
  return config.pockets.map((p) =>
    active === null ? '?' : active.includes(p.id) ? formatMultiplier(payTable.multipliersBps[p.id]) : '×0',
  )
}

/** The round's active pockets from its seed, or null before a round (or for a seed that doesn't parse). */
export function activeFor(config: MachineConfig, seedHex: string | null, roundId: bigint | null): number[] | null {
  if (seedHex === null || roundId === null) return null
  try {
    return activePockets(parseSeed(seedHex), roundId, config.pockets.length)
  } catch {
    return null
  }
}

/**
 * Tier per pocket. During a round: 大 for its active pockets, 小 for the rest (they pay nothing).
 * Before a round: by multiplier, or every pocket 中 when there is no pay table.
 */
export function pocketTiers(
  config: MachineConfig,
  payTable: PayTable | null,
  active: readonly number[] | null = null,
): readonly Tier[] {
  if (active) return config.pockets.map((p) => (active.includes(p.id) ? 'large' : 'small'))
  return config.pockets.map((p) => (payTable ? tierOf(payTable.multipliersBps[p.id]) : 'medium'))
}
