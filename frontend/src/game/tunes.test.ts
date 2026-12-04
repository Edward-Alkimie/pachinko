import { describe, expect, it } from 'vitest'
import { CHANCE_TUNES, noteHz, pickChanceTune, tuneSeconds } from './tunes'

describe('CHANCE tunes', () => {
  it('has 16 tunes, each long enough to enjoy (8–15 s; the ten added later 10–15 s)', () => {
    expect(CHANCE_TUNES).toHaveLength(16)
    CHANCE_TUNES.forEach((t, i) => {
      const s = tuneSeconds(t)
      expect(s, t.title).toBeGreaterThanOrEqual(i < 6 ? 8 : 10)
      expect(s, t.title).toBeLessThanOrEqual(15)
    })
    expect(new Set(CHANCE_TUNES.map((t) => t.title)).size).toBe(16)
  })

  it('keeps every part of a tune the same length (the parts line up)', () => {
    for (const t of CHANCE_TUNES) {
      const lengths = t.parts.map((p) => p.notes.reduce((sum, [, b]) => sum + b, 0))
      expect(Math.max(...lengths) - Math.min(...lengths), t.title).toBeLessThanOrEqual(4)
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
