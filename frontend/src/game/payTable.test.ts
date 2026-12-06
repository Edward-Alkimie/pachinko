import { describe, expect, it } from 'vitest'
import { DEFAULT_CONFIG } from '@pachinko/physics'
import { activeFor, formatMultiplier, payTableFor, pocketLabels, pocketTiers, tierOf } from './payTable'

const SEED = '000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f'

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

describe('activeFor', () => {
  it("is the round's active pockets (docs/SPEC.md §8 test vector)", () => {
    expect(activeFor(DEFAULT_CONFIG, SEED, 1n)).toEqual([1, 2, 5])
  })

  it('is null before a round or for a bad seed', () => {
    expect(activeFor(DEFAULT_CONFIG, null, 1n)).toBeNull()
    expect(activeFor(DEFAULT_CONFIG, SEED, null)).toBeNull()
    expect(activeFor(DEFAULT_CONFIG, 'abc', 1n)).toBeNull()
  })
})

describe('pocketTiers during a round', () => {
  it('makes the active pockets 大 and the rest 小, whatever the multipliers', () => {
    const payTable = { multipliersBps: new Array(7).fill(21_700), betMist: 1n }
    const expected = ['small', 'large', 'large', 'small', 'small', 'large', 'small']
    expect(pocketTiers(DEFAULT_CONFIG, payTable, [1, 2, 5])).toEqual(expected)
    expect(pocketTiers(DEFAULT_CONFIG, null, [1, 2, 5])).toEqual(expected)
  })
})

describe('pocketLabels', () => {
  const payTable = { multipliersBps: new Array(7).fill(21_700), betMist: 1n }

  it('shows the multiplier only on active pockets, ×0 on the rest', () => {
    expect(pocketLabels(DEFAULT_CONFIG, payTable, [1, 2, 5])).toEqual(['×0', '×2.17', '×2.17', '×0', '×0', '×2.17', '×0'])
  })

  it('shows ? before a round, and null (pocket numbers) without a pay table', () => {
    expect(pocketLabels(DEFAULT_CONFIG, payTable, null)).toEqual(new Array(7).fill('?'))
    expect(pocketLabels(DEFAULT_CONFIG, null, [1, 2, 5])).toBeNull()
  })
})
