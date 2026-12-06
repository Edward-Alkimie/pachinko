import { describe, expect, it } from 'vitest'
import { BET_PRESETS_MIST, MIN_BET_MIST, betProblem, formatBetSui, maxBetMist, parseSui } from './bet'

describe('parseSui', () => {
  it('reads SUI amounts with up to 9 decimals as MIST', () => {
    expect(parseSui('0.01')).toBe(10_000_000n)
    expect(parseSui('1.5')).toBe(1_500_000_000n)
    expect(parseSui('.02')).toBe(20_000_000n)
    expect(parseSui(' 2 ')).toBe(2_000_000_000n)
    expect(parseSui('0.000000001')).toBe(1n)
  })

  it('is null for anything else', () => {
    for (const text of ['', '.', 'abc', '1,5', '-1', '1e3', '0.0000000001']) expect(parseSui(text)).toBeNull()
  })
})

describe('formatBetSui', () => {
  it('writes the shortest SUI amount', () => {
    expect(BET_PRESETS_MIST.map(formatBetSui)).toEqual(['0.01', '0.05', '0.1'])
    expect(formatBetSui(1_000_000_000n)).toBe('1')
    expect(formatBetSui(42_735_042n)).toBe('0.042735042')
  })
})

describe('maxBetMist', () => {
  const flat = new Array(7).fill('21700')

  it('is what the treasury can cover in the worst case: treasury ÷ (largest multiplier − 1)', () => {
    // 0.05 SUI ÷ 1.17
    expect(maxBetMist(50_000_000n, flat)).toBe(42_735_042n)
    expect(maxBetMist(117_000_000n, flat)).toBe(100_000_000n)
    expect(maxBetMist(0n, flat)).toBe(0n)
    // the largest multiplier decides
    expect(maxBetMist(100n, ['10000', '30000', '5000'])).toBe(50n)
  })

  it('is no limit when no pocket pays more than 1×', () => {
    expect(maxBetMist(0n, ['10000', '5000'])).toBeNull()
  })
})

describe('betProblem', () => {
  it('accepts a bet between the minimum and the limit', () => {
    expect(betProblem(10_000_000n, 42_735_042n)).toBeNull()
    expect(betProblem(MIN_BET_MIST, null)).toBeNull()
  })

  it('explains what is wrong', () => {
    expect(betProblem(null, null)).toMatch(/Enter a bet/)
    expect(betProblem(MIN_BET_MIST - 1n, null)).toMatch(/Min bet is 0.001 SUI/)
    expect(betProblem(50_000_000n, 42_735_042n)).toMatch(/Max bet is 0.042735042 SUI/)
    expect(betProblem(MIN_BET_MIST, 0n)).toMatch(/too low on funds/)
  })
})
