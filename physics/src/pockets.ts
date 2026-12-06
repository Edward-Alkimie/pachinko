/**
 * Active pockets: each round only ACTIVE_POCKETS of the pockets pay (docs/SPEC.md §8).
 * They come from the same round seed as the launches, under their own tag, so they are fixed when the
 * seed is drawn and say nothing about the launches:
 *
 *   bytes = SHA-256("PACHINKO-POCKETS-V1" ‖ seed (32) ‖ u64 BE round_id)
 *   ids   = [0, 1, …, pocketCount − 1]
 *   for i in 0 .. ACTIVE_POCKETS − 1:
 *     j = i + u32_be(bytes[4i .. 4i+4]) mod (pocketCount − i);  swap ids[i], ids[j]
 *   active = ids[0 .. ACTIVE_POCKETS] sorted ascending
 *
 * Plain SHA-256 (not HMAC) because Move has `sha2_256` but no HMAC-SHA256;
 * `verification::active_pockets` computes the same on-chain. Doesn't affect the simulation or result hash.
 */
import { sha256 } from '@noble/hashes/sha2'
import { SEED_BYTES } from './seed'

/** Pockets that pay in each round. */
export const ACTIVE_POCKETS = 3
const POCKETS_TAG = 'PACHINKO-POCKETS-V1'

/** The round's active pocket ids, ascending. */
export function activePockets(seed: Uint8Array, roundId: bigint, pocketCount: number): number[] {
  if (seed.length !== SEED_BYTES) throw new Error(`seed must be ${SEED_BYTES} bytes`)
  if (roundId < 0n || roundId >= 2n ** 64n) throw new RangeError('roundId must fit in u64')
  if (!Number.isInteger(pocketCount) || pocketCount < ACTIVE_POCKETS || pocketCount > 0xfffe) {
    throw new RangeError(`pocketCount must be an integer ${ACTIVE_POCKETS}..65534 (got ${pocketCount})`)
  }
  const tag = new TextEncoder().encode(POCKETS_TAG)
  const message = new Uint8Array(tag.length + SEED_BYTES + 8)
  message.set(tag, 0)
  message.set(seed, tag.length)
  new DataView(message.buffer).setBigUint64(tag.length + SEED_BYTES, roundId, false)
  const bytes = sha256(message)
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)

  const ids = Array.from({ length: pocketCount }, (_, i) => i)
  for (let i = 0; i < ACTIVE_POCKETS; i++) {
    const j = i + (view.getUint32(4 * i, false) % (pocketCount - i))
    ;[ids[i], ids[j]] = [ids[j], ids[i]]
  }
  return ids.slice(0, ACTIVE_POCKETS).sort((a, b) => a - b)
}
