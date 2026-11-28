/**
 * Result hash v2 (docs/SPEC.md §8.4): SHA-256 over
 *
 *   "PACHINKO-RESULT-V2" ‖ u16 BE len(version) ‖ version ‖ seed (32) ‖ u64 BE round id
 *   ‖ u32 BE ball count ‖ per ball, in ball-id order:
 *       pocket i8 (−1 = lost) ‖ bonus u8 ‖ flags u8 ‖ landedTick u32 BE (0xFFFFFFFF = lost)
 *
 * The landing ticks are hashed so the landing order (which storm and patterns depend on) is bound too.
 */
import { sha256 } from '@noble/hashes/sha2'
import { SEED_BYTES } from '../seed'

const DOMAIN_TAG = 'PACHINKO-RESULT-V2'
export const FLAG_BLESSED = 0b01
export const FLAG_JUMPED = 0b10
export const NEVER_LANDED = 0xffffffff
const BYTES_PER_BALL = 7

export interface BallRecord {
  /** Pocket index, or −1 when the marble was lost (timeout, fell out, round ended). */
  readonly pocket: number
  /** Bonus points collected on the way: rune +1, sky jump +5, portal +2. */
  readonly bonus: number
  /** `FLAG_BLESSED` (went through the portal) | `FLAG_JUMPED` (cleared the sky jump). */
  readonly flags: number
  /** Tick it landed in a pocket; `NEVER_LANDED` when lost. */
  readonly landedTick: number
}

export interface RoundResultV2Input {
  readonly version: string
  readonly seed: Uint8Array
  readonly roundId: bigint
  readonly balls: readonly BallRecord[]
}

function checkByte(name: string, v: number, min: number, max: number) {
  if (!Number.isInteger(v) || v < min || v > max) throw new RangeError(`${name} must be an integer ${min}..${max} (got ${v})`)
}

export function encodeRoundResultV2({ version, seed, roundId, balls }: RoundResultV2Input): Uint8Array {
  const enc = new TextEncoder()
  const tag = enc.encode(DOMAIN_TAG)
  const ver = enc.encode(version)
  if (ver.length > 0xffff) throw new RangeError('version is too long')
  if (seed.length !== SEED_BYTES) throw new Error(`seed must be ${SEED_BYTES} bytes`)
  if (roundId < 0n || roundId >= 2n ** 64n) throw new RangeError('roundId must fit in u64')

  const out = new Uint8Array(tag.length + 2 + ver.length + SEED_BYTES + 8 + 4 + BYTES_PER_BALL * balls.length)
  const view = new DataView(out.buffer)
  let at = 0
  out.set(tag, at); at += tag.length
  view.setUint16(at, ver.length, false); at += 2
  out.set(ver, at); at += ver.length
  out.set(seed, at); at += SEED_BYTES
  view.setBigUint64(at, roundId, false); at += 8
  view.setUint32(at, balls.length, false); at += 4
  for (const b of balls) {
    checkByte('pocket', b.pocket, -1, 0x7f)
    checkByte('bonus', b.bonus, 0, 0xff)
    checkByte('flags', b.flags, 0, FLAG_BLESSED | FLAG_JUMPED)
    checkByte('landedTick', b.landedTick, 0, NEVER_LANDED)
    if ((b.pocket === -1) !== (b.landedTick === NEVER_LANDED)) {
      throw new RangeError('a lost ball (pocket −1) must have landedTick NEVER_LANDED, and only a lost ball')
    }
    view.setInt8(at, b.pocket); at += 1
    view.setUint8(at, b.bonus); at += 1
    view.setUint8(at, b.flags); at += 1
    view.setUint32(at, b.landedTick, false); at += 4
  }
  return out
}

export function hashRoundResultV2(input: RoundResultV2Input): string {
  return Array.from(sha256(encodeRoundResultV2(input)), (b) => b.toString(16).padStart(2, '0')).join('')
}
