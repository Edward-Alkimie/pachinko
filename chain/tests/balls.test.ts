import { describe, expect, it } from 'vitest'
import { encodeRoundResultV2, parseSeed } from '@pachinko/physics'
import { BYTES_PER_BALL, fromOnchainBalls, toOnchainBalls, type OnchainBall } from '../src/balls'

const NEVER = 0xffffffff
const BALLS: OnchainBall[] = [
  { pocket: 3, bonus: 0, flags: 0, landedTick: 100 },
  { pocket: -1, bonus: 7, flags: 2, landedTick: NEVER },
  { pocket: 6, bonus: 255, flags: 3, landedTick: 0x01020304 },
]

describe('ball records on chain (7 bytes each, the RESULT-V2 layout)', () => {
  it('encodes pocket (−1 = 0xFF), bonus, flags, landed tick big-endian', () => {
    const bytes = toOnchainBalls(BALLS)
    expect(bytes).toHaveLength(BALLS.length * BYTES_PER_BALL)
    expect(Buffer.from(bytes).toString('hex')).toBe('03000000000064' + 'ff0702ffffffff' + '06ff0301020304')
    expect(fromOnchainBalls(bytes)).toEqual(BALLS)
    expect(fromOnchainBalls(Array.from(bytes))).toEqual(BALLS) // BCS gives number[]
  })

  it('is exactly the tail of the bytes physics hashes', () => {
    const seed = parseSeed('00'.repeat(32))
    const full = encodeRoundResultV2({ version: 'pachinko-v0.2.0', seed, roundId: 1n, balls: BALLS })
    expect(Array.from(full.slice(full.length - BALLS.length * BYTES_PER_BALL))).toEqual(Array.from(toOnchainBalls(BALLS)))
  })

  it('rejects bytes that are not whole records, and fields out of range', () => {
    expect(() => fromOnchainBalls([3, 0, 0, 0, 0, 0])).toThrow(/7 bytes/)
    expect(() => toOnchainBalls([{ pocket: 3, bonus: 256, flags: 0, landedTick: 1 }])).toThrow(/bonus/)
    expect(() => toOnchainBalls([{ pocket: 128, bonus: 0, flags: 0, landedTick: 1 }])).toThrow(/pocket/)
  })
})
