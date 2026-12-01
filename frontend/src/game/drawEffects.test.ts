import { describe, expect, it } from 'vitest'
import { DEFAULT_CONFIG } from '@pachinko/physics'
import { drawScoreDisplays } from './drawEffects'
import { fakeContext } from './fakeContext'
import { BOARD_COLORS } from './theme'

describe('drawScoreDisplays', () => {
  it('shows empty Sakura LCDs before a round', () => {
    const f = fakeContext()
    drawScoreDisplays(f.ctx, DEFAULT_CONFIG, 10, null)
    expect(f.texts()).toEqual(['玉 BALLS', `0/${DEFAULT_CONFIG.timing.ballsPerRound}`, '勝 WIN (SUI)', '—'])
    expect(f.values('fillStyle')).toContain(BOARD_COLORS.display)
    expect(f.values('font').map(String).some((font) => font.includes('VT323'))).toBe(true)
  })

  it('shows balls landed and the winnings so far, lit', () => {
    const f = fakeContext()
    drawScoreDisplays(f.ctx, DEFAULT_CONFIG, 10, { landed: 42, total: 100, winMist: 12_340_000n })
    expect(f.texts()).toEqual(['玉 BALLS', '42/100', '勝 WIN (SUI)', '0.0123'])
    expect(f.values('fillStyle')).toContain(BOARD_COLORS.displayText)
  })
})
