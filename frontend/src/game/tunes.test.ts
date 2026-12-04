import { describe, expect, it } from 'vitest'
import { CHANCE_TUNES, noteHz, pickChanceTune, tuneSeconds } from './tunes'

describe('CHANCE tunes', () => {
  it('has at least 5 tunes, each long enough to enjoy (about 8–14 s)', () => {
    expect(CHANCE_TUNES.length).toBeGreaterThanOrEqual(5)
    for (const t of CHANCE_TUNES) {
      const s = tuneSeconds(t)
      expect(s, t.title).toBeGreaterThanOrEqual(8)
      expect(s, t.title).toBeLessThanOrEqual(14)
    }
  })

  it('uses only valid note names', () => {
    expect(noteHz('A4')).toBeCloseTo(440)
    expect(noteHz('C5')).toBeCloseTo(523.25, 1)
    expect(noteHz('Bb3')).toBeCloseTo(233.08, 1)
    for (const t of CHANCE_TUNES) for (const p of t.parts) for (const [n] of p.notes) if (n !== '-') expect(() => noteHz(n)).not.toThrow()
  })

  it('picks at random, never the same tune twice in a row', () => {
    const first = pickChanceTune(() => 0)
    expect(pickChanceTune(() => 0)).not.toBe(first)
    const seen = new Set(Array.from({ length: 200 }, () => pickChanceTune()))
    expect(seen.size).toBe(CHANCE_TUNES.length)
  })
})
