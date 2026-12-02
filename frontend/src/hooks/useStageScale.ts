/**
 * The Sakura cabinet is laid out on a fixed 1920×1080 stage (like the prototype in sakura-pachinko/)
 * and scaled as a whole to fit the window. Below STACK_BELOW px wide that would shrink text past
 * reading size, so the page stacks into one scrolling column instead (scale 1, normal flow).
 */
import { useEffect, useState } from 'react'

export const STAGE = { width: 1920, height: 1080 } as const
/** Narrower windows get the stacked layout. */
export const STACK_BELOW = 1000

export interface StageLayout {
  readonly mode: 'stage' | 'stacked'
  /** CSS scale applied to the stage; always 1 when stacked. */
  readonly scale: number
}

export function stageLayout(width: number, height: number): StageLayout {
  if (width < STACK_BELOW) return { mode: 'stacked', scale: 1 }
  return { mode: 'stage', scale: Math.min(width / STAGE.width, height / STAGE.height) }
}

/** The layout for the current window, updated on resize. */
export function useStageScale(): StageLayout {
  const [layout, setLayout] = useState(() => stageLayout(window.innerWidth, window.innerHeight))
  useEffect(() => {
    const update = () => setLayout(stageLayout(window.innerWidth, window.innerHeight))
    window.addEventListener('resize', update)
    return () => window.removeEventListener('resize', update)
  }, [])
  return layout
}
