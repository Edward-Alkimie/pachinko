import { describe, expect, it } from 'vitest'
import { DEFAULT_CONFIG } from '../src/config'
import { pocketCentres } from '../src/geometry'

describe('pocketCentres', () => {
  it('returns the middle of each pocket, just below the exit line (for labels)', () => {
    const centres = pocketCentres(DEFAULT_CONFIG)
    expect(centres.map((c) => c.id)).toEqual([0, 1, 2, 3, 4, 5, 6])
    expect(centres[1].x).toBe((23 + 38) / 2)
    for (const c of centres) {
      expect(c.y).toBeGreaterThan(DEFAULT_CONFIG.exitY)
      expect(c.y).toBeLessThan(DEFAULT_CONFIG.board.height)
    }
  })
})
