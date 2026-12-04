import { describe, expect, it } from 'vitest'
import { DEFAULT_CONFIG, type Frame } from '@pachinko/physics'
import { bellRingTimeline, CHANCE_RINGS, reachedChance } from './bells'

const [bellA, bellB] = DEFAULT_CONFIG.bells
const r = DEFAULT_CONFIG.ball.radius
const at = (tick: number, balls: { id: number; x: number; y: number }[]): Frame => ({ tick, balls })
const far = { x: 60, y: 10 }

describe('bellRingTimeline (display only, like sakura-pachinko bellRings)', () => {
  it('counts a ring each time a ball enters a bell ring, per frame, cumulatively', () => {
    const frames = [
      at(2, [{ id: 0, ...far }]),
      at(4, [{ id: 0, x: bellA.x, y: bellA.y - bellA.ringRadius - r + 0.5 }]), // ball 0 enters bell A
      at(6, [{ id: 0, x: bellA.x, y: bellA.y - 1 }]), // still inside: no new ring
      at(8, [{ id: 0, ...far }, { id: 1, x: bellB.x + 2, y: bellB.y }]), // ball 0 leaves; ball 1 enters bell B
      at(10, [{ id: 0, x: bellA.x, y: bellA.y }]), // ball 0 enters bell A again
    ]
    expect(bellRingTimeline(frames, DEFAULT_CONFIG)).toEqual([0, 1, 1, 2, 3])
  })

  it('is zero without frames or bells', () => {
    expect(bellRingTimeline([], DEFAULT_CONFIG)).toEqual([])
    expect(bellRingTimeline([at(2, [{ id: 0, x: bellA.x, y: bellA.y }])], { ...DEFAULT_CONFIG, bells: [] })).toEqual([0])
  })

  it('cues the CHANCE tune once, when the rings reach 10', () => {
    expect(CHANCE_RINGS).toBe(10)
    expect(reachedChance(8, 9)).toBe(false)
    expect(reachedChance(9, 10)).toBe(true)
    expect(reachedChance(7, 12)).toBe(true) // a jump within one animation frame still counts
    expect(reachedChance(10, 11)).toBe(false) // already past: no second tune
  })
})
