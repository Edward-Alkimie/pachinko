/**
 * Ball records between physics and the contract (docs/SPEC.md §8.4, `scoring.move`): 7 bytes per
 * ball, the exact bytes the RESULT-V2 hash covers, so the operator, verifiers and the page all
 * submit and read the same thing.
 *
 *   pocket i8 (−1 = lost, 0xFF) · bonus u8 · flags u8 · landed tick u32 big-endian (0xFFFFFFFF = never)
 *
 * `OnchainBall` has the same shape as physics `BallRecord`, so records pass straight through.
 */
export interface OnchainBall {
  /** Pocket index, or −1 when the marble was lost. */
  readonly pocket: number
  readonly bonus: number
  /** 1 blessed (portal) | 2 jumped (sky jump). */
  readonly flags: number
  /** Tick it landed; 0xFFFFFFFF when lost. */
  readonly landedTick: number
}

export const BYTES_PER_BALL = 7

function check(name: string, v: number, min: number, max: number) {
  if (!Number.isInteger(v) || v < min || v > max) throw new RangeError(`${name} must be an integer ${min}..${max} (got ${v})`)
}

/** Records → the bytes `submit_result` / `vote` / `resolve_by_admin` take. */
export function toOnchainBalls(balls: readonly OnchainBall[]): Uint8Array {
  const out = new Uint8Array(balls.length * BYTES_PER_BALL)
  const view = new DataView(out.buffer)
  balls.forEach((b, i) => {
    check('pocket', b.pocket, -1, 0x7f)
    check('bonus', b.bonus, 0, 0xff)
    check('flags', b.flags, 0, 0xff)
    check('landedTick', b.landedTick, 0, 0xffffffff)
    const at = i * BYTES_PER_BALL
    view.setInt8(at, b.pocket)
    view.setUint8(at + 1, b.bonus)
    view.setUint8(at + 2, b.flags)
    view.setUint32(at + 3, b.landedTick, false)
  })
  return out
}

/** Bytes read from the chain (an event or the Submission) → records. */
export function fromOnchainBalls(bytes: Uint8Array | readonly number[]): OnchainBall[] {
  if (bytes.length % BYTES_PER_BALL !== 0) throw new RangeError(`ball records are ${BYTES_PER_BALL} bytes each (got ${bytes.length} bytes)`)
  const u8 = Uint8Array.from(bytes)
  const view = new DataView(u8.buffer)
  return Array.from({ length: u8.length / BYTES_PER_BALL }, (_, i) => {
    const at = i * BYTES_PER_BALL
    return { pocket: view.getInt8(at), bonus: view.getUint8(at + 1), flags: view.getUint8(at + 2), landedTick: view.getUint32(at + 3, false) }
  })
}
