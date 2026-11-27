import { describe, expect, it } from 'vitest'
import { DEFAULT_CONFIG } from '@pachinko/physics'
import { formatMultiplier, payTableFor, pocketTiers, tierOf } from './payTable'

describe('tierOf', () => {
  it('sorts pockets into 小 / 中 / 大 by multiplier', () => {
    expect(tierOf(5_000)).toBe('small')
    expect(tierOf(9_999)).toBe('small')
    expect(tierOf(10_000)).toBe('medium')
    expect(tierOf(49_999)).toBe('medium')
    expect(tierOf(50_000)).toBe('large')
  })
})

describe('formatMultiplier', () => {
  it('writes basis points as a short multiplier', () => {
    expect(formatMultiplier(10_000)).toBe('×1')
    expect(formatMultiplier(5_000)).toBe('×0.5')
    expect(formatMultiplier(25_000)).toBe('×2.5')
    expect(formatMultiplier(100_000)).toBe('×10')
    expect(formatMultiplier(3_333)).toBe('×0.33')
  })
})

describe('payTableFor', () => {
  const seven = ['10000', '10000', '10000', '10000', '10000', '10000', '10000']

  it('reads the deployment multipliers', () => {
    expect(payTableFor(DEFAULT_CONFIG, seven, 10n)).toEqual({ multipliersBps: seven.map(Number), betMist: 10n })
  })

  it('is null when missing, the wrong length, or not whole numbers', () => {
    expect(payTableFor(DEFAULT_CONFIG, undefined, 10n)).toBeNull()
    expect(payTableFor(DEFAULT_CONFIG, ['10000'], 10n)).toBeNull()
    expect(payTableFor(DEFAULT_CONFIG, [...seven.slice(1), 'x'], 10n)).toBeNull()
  })
})

describe('pocketTiers', () => {
  it('is all 中 without a pay table', () => {
    expect(pocketTiers(DEFAULT_CONFIG, null)).toEqual(new Array(7).fill('medium'))
  })

  it('follows the multipliers', () => {
    const payTable = { multipliersBps: [5_000, 10_000, 20_000, 100_000, 20_000, 10_000, 5_000], betMist: 1n }
    expect(pocketTiers(DEFAULT_CONFIG, payTable)).toEqual([
      'small', 'medium', 'medium', 'large', 'medium', 'medium', 'small',
    ])
  })
})
