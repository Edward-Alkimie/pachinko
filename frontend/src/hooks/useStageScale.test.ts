import { describe, expect, it } from 'vitest'
import { STACK_BELOW, STAGE, stageLayout } from './useStageScale'

describe('stageLayout', () => {
  it('fits the 1920×1080 stage to a full-HD window at 1×', () => {
    expect(stageLayout(1920, 1080)).toEqual({ mode: 'stage', scale: 1 })
  })

  it('scales by the tighter side so the whole stage fits', () => {
    expect(stageLayout(1280, 720)).toEqual({ mode: 'stage', scale: 1280 / STAGE.width })
    expect(stageLayout(2560, 1080)).toEqual({ mode: 'stage', scale: 1 }) // height-bound
    expect(stageLayout(1200, 1200)).toEqual({ mode: 'stage', scale: 1200 / STAGE.width }) // width-bound
  })

  it('scales up on windows larger than the stage', () => {
    expect(stageLayout(3840, 2160).scale).toBe(2)
  })

  it('stacks below the breakpoint instead of shrinking to an unreadable size', () => {
    expect(stageLayout(STACK_BELOW - 1, 800)).toEqual({ mode: 'stacked', scale: 1 })
    expect(stageLayout(375, 812)).toEqual({ mode: 'stacked', scale: 1 })
    expect(stageLayout(STACK_BELOW, 800).mode).toBe('stage')
  })
})
