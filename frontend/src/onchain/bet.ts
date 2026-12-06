/**
 * Bet size (pure): the presets, parsing a typed SUI amount, and the largest bet the page allows.
 *
 *   max bet = treasury × 10 000 / (largest multiplier − 10 000)
 *
 * The bet joins the treasury before the payout, so the house's worst case is the profit on a round where
 * every ball lands in an active pocket: bet × (largest multiplier − 1×). At 2.17× that is treasury ÷ 1.17.
 * If the treasury still can't cover a win, the contract pays out the whole treasury (docs/CONTRACTS.md §6);
 * this limit keeps page players clear of that.
 */
const MIST_PER_SUI = 1_000_000_000n
const BPS = 10_000n

/** The bet chips: 0.01 / 0.05 / 0.1 SUI. */
export const BET_PRESETS_MIST: readonly bigint[] = [10_000_000n, 50_000_000n, 100_000_000n]
/** Smallest bet the page allows: 0.001 SUI (below that, gas costs more than the bet). */
export const MIN_BET_MIST = 1_000_000n

/** `0.01`, `1.5`, `12`: SUI with up to 9 decimals → MIST; null if it isn't a number of that form. */
export function parseSui(text: string): bigint | null {
  const m = /^\s*(\d*)(?:\.(\d{0,9}))?\s*$/.exec(text)
  if (!m || (m[1] === '' && !m[2])) return null
  return BigInt(m[1] || '0') * MIST_PER_SUI + BigInt((m[2] ?? '').padEnd(9, '0'))
}

/** MIST → the shortest SUI string: `0.01`, `0.0234`, `1`. */
export function formatBetSui(mist: bigint): string {
  const whole = mist / MIST_PER_SUI
  const frac = String(mist % MIST_PER_SUI).padStart(9, '0').replace(/0+$/, '')
  return frac ? `${whole}.${frac}` : String(whole)
}

/** The largest bet the treasury can cover in the worst case, or null when no win can exceed the bet. */
export function maxBetMist(treasuryMist: bigint, multipliersBps: readonly string[]): bigint | null {
  const largest = multipliersBps.reduce((m, v) => (BigInt(v) > m ? BigInt(v) : m), 0n)
  return largest > BPS ? (treasuryMist * BPS) / (largest - BPS) : null
}

/** Why `bet` can't be placed (null = fine). `max` null = no limit. */
export function betProblem(bet: bigint | null, max: bigint | null): string | null {
  if (bet === null) return 'Enter a bet in SUI, e.g. 0.02.'
  if (bet < MIN_BET_MIST) return `Min bet is ${formatBetSui(MIN_BET_MIST)} SUI.`
  if (max !== null && max < MIN_BET_MIST) return 'The house is too low on funds to take a bet.'
  if (max !== null && bet > max) return `Max bet is ${formatBetSui(max)} SUI (what the house can cover).`
  return null
}
