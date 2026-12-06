import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { ACTIVE_POCKETS, activePockets } from '../src/pockets'
import { parseSeed } from '../src/seed'

const SEED = parseSeed('000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f')

describe('activePockets', () => {
  it('matches the docs/SPEC.md §8 test vectors (also checked in Move)', () => {
    expect(activePockets(SEED, 1n, 7)).toEqual([1, 2, 5])
    expect(activePockets(SEED, 2n, 7)).toEqual([0, 4, 6])
    expect(activePockets(SEED, 42n, 7)).toEqual([0, 1, 6])
  })

  it('follows the spec: SHA-256 of tag ‖ seed ‖ round id, then a partial Fisher–Yates', () => {
    const round = Buffer.alloc(8)
    round.writeBigUInt64BE(7n)
    const bytes = createHash('sha256').update('PACHINKO-POCKETS-V1').update(SEED).update(round).digest()
    const ids = [0, 1, 2, 3, 4, 5, 6]
    for (let i = 0; i < 3; i++) {
      const j = i + (bytes.readUInt32BE(4 * i) % (7 - i))
      ;[ids[i], ids[j]] = [ids[j], ids[i]]
    }
    expect(activePockets(SEED, 7n, 7)).toEqual(ids.slice(0, 3).sort((a, b) => a - b))
  })

  it('returns 3 distinct, sorted, in-range pockets', () => {
    for (let r = 1n; r <= 300n; r++) {
      const a = activePockets(SEED, r, 7)
      expect(a).toHaveLength(ACTIVE_POCKETS)
      expect(new Set(a).size).toBe(ACTIVE_POCKETS)
      expect([...a].sort((x, y) => x - y)).toEqual(a)
      expect(a.every((p) => p >= 0 && p < 7)).toBe(true)
    }
  })

  it('makes every pocket active about 3/7 of the time', () => {
    const counts = new Array(7).fill(0)
    const rounds = 7000
    for (let r = 1; r <= rounds; r++) activePockets(SEED, BigInt(r), 7).forEach((p) => counts[p]++)
    for (const c of counts) expect(Math.abs(c / rounds - 3 / 7)).toBeLessThan(0.02)
  })

  it('rejects bad inputs', () => {
    expect(() => activePockets(new Uint8Array(31), 1n, 7)).toThrow(/32 bytes/)
    expect(() => activePockets(SEED, -1n, 7)).toThrow(RangeError)
    expect(() => activePockets(SEED, 1n, 2)).toThrow(RangeError)
  })
})
