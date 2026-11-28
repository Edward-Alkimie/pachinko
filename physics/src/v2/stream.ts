/**
 * Randomness v2 (docs/SPEC.md §8.3): one stream of units per ball.
 *
 *   block(k) = HMAC-SHA256(key = seed, msg = round_id u64 BE ‖ ball_id u32 BE ‖ 0x02 ‖ k u32 BE)
 *   each block = 8 units, unit = u32 BE / 2^32 ∈ [0, 1), drawn in order: block 0 unit 0, 1, …, 7, block 1 …
 *
 * A ball draws its launch speed first, then each jitter (breath, updraft, unstick) as it happens,
 * in tick order, so the draw order is fixed by the (deterministic) simulation.
 */
import { SEED_BYTES, bytesToUnit, hmacSha256 } from '../seed'

export const EVENT_BALL_STREAM = 0x02
export const UNITS_PER_BLOCK = 8
const MESSAGE_BYTES = 17
const U64_MAX = 2n ** 64n - 1n
const U32_MAX = 2 ** 32 - 1

export function encodeStreamMessage(roundId: bigint, ballId: number, block: number): Uint8Array {
  if (roundId < 0n || roundId > U64_MAX) throw new RangeError(`roundId must fit in u64 (got ${roundId})`)
  for (const [name, v] of [
    ['ballId', ballId],
    ['block', block],
  ] as const) {
    if (!Number.isInteger(v) || v < 0 || v > U32_MAX) throw new RangeError(`${name} must be a u32 (got ${v})`)
  }
  const msg = new Uint8Array(MESSAGE_BYTES)
  const view = new DataView(msg.buffer)
  view.setBigUint64(0, roundId, false)
  view.setUint32(8, ballId, false)
  view.setUint8(12, EVENT_BALL_STREAM)
  view.setUint32(13, block, false)
  return msg
}

export interface BallStream {
  /** Next unit in [0, 1). */
  unit(): number
  /** Next value in [a, b): a + unit·(b − a). */
  between(a: number, b: number): number
  /** Units drawn so far. */
  readonly drawn: number
}

export function ballStream(seed: Uint8Array, roundId: bigint, ballId: number): BallStream {
  if (seed.length !== SEED_BYTES) throw new Error(`seed must be ${SEED_BYTES} bytes (got ${seed.length})`)
  let block = new Uint8Array(0)
  let drawn = 0
  const unit = () => {
    const k = drawn % UNITS_PER_BLOCK
    if (k === 0) block = hmacSha256(seed, encodeStreamMessage(roundId, ballId, drawn / UNITS_PER_BLOCK))
    drawn++
    return bytesToUnit(block, 4 * k)
  }
  return {
    unit,
    between: (a, b) => a + unit() * (b - a),
    get drawn() {
      return drawn
    },
  }
}
