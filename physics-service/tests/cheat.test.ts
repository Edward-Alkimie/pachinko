import { NEVER_LANDED } from '@pachinko/physics'
import { describe, expect, it } from 'vitest'
import { forgeBalls, parseCheat } from '../src/operator/cheat'

describe('operator cheat mode', () => {
  it('is honest when OPERATOR_CHEAT is unset or blank', () => {
    expect(parseCheat(undefined)).toBeNull()
    expect(parseCheat('  ')).toBeNull()
  })

  it('rejects an unknown cheat', () => {
    expect(() => parseCheat('jackpot')).toThrow(/shortchange/)
  })

  it('shortchange reports every ball as lost (a valid record that pays nothing)', () => {
    const honest = [
      { pocket: 3, bonus: 5, flags: 1, landedTick: 100 },
      { pocket: -1, bonus: 0, flags: 0, landedTick: NEVER_LANDED },
    ]
    const lost = { pocket: -1, bonus: 0, flags: 0, landedTick: NEVER_LANDED }
    expect(forgeBalls(parseCheat('shortchange')!, honest)).toEqual([lost, lost])
  })
})
