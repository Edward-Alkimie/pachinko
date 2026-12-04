/**
 * Demo-only cheating verifier (`npm run verifier:cheat`), so the committee's slashing can be seen live.
 * One of the VERIFIER_PRIVATE_KEYS (VERIFIER_CHEAT_INDEX, 1-based; the last key when unset) votes a
 * wrong result:
 *
 *   operator's result is wrong → copy it (the verifier colludes with a cheating operator)
 *   operator's result is right → vote a made-up wrong one (every ball "never landed")
 *
 * Either way its vote differs from the true result, so once the 2 honest votes decide, the settlement
 * slashes half its stake and removes it from the pool. That only happens if it voted before the
 * deciding vote, so the verifier node makes the cheater vote first (docs/CONTRACTS.md §11).
 */
import { OUTCOME_NONE } from '@pachinko/physics'

/** The 0-based index of the cheating key from VERIFIER_CHEAT_INDEX (1-based), or the last key when unset. */
export function parseCheatIndex(value: string | undefined, keyCount: number): number {
  const text = value?.trim()
  if (!text) return keyCount - 1
  const index = Number(text)
  if (!Number.isInteger(index) || index < 1 || index > keyCount) {
    throw new Error(`VERIFIER_CHEAT_INDEX must be a key number from 1 to ${keyCount} (got "${text}")`)
  }
  return index - 1
}

const same = (a: readonly number[], b: readonly number[]) => a.length === b.length && a.every((x, i) => x === b[i])

/** The outcomes the cheating verifier votes: always different from `honest`. */
export function lyingOutcomes(honest: readonly number[], submitted: readonly number[]): number[] {
  if (!same(submitted, honest)) return [...submitted]
  const forged = honest.map(() => OUTCOME_NONE)
  // If every ball truly missed, "never landed" would be the truth: put the first ball in pocket 0 instead.
  if (same(forged, honest) && forged.length > 0) forged[0] = 0
  return forged
}
