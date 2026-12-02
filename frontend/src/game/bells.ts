/**
 * Bell rings, for display only (the 鈴 BELLS LCD, the bell lamps and the 大当たり CHANCE! banner), counted
 * like sakura-pachinko's `bellRings`: every time a ball enters a bell's ring. Bells never affect the
 * result or payout. Counted from the replay's recorded frames, so it replays identically.
 */
import type { Frame, MachineConfig } from '@pachinko/physics'

/** Rings so far at each recorded frame (cumulative, one number per frame). */
export function bellRingTimeline(frames: readonly Frame[], config: MachineConfig): number[] {
  const r = config.ball.radius
  const inside = new Map<number, boolean[]>()
  let rings = 0
  return frames.map((frame) => {
    for (const ball of frame.balls) {
      const flags = inside.get(ball.id) ?? config.bells.map(() => false)
      config.bells.forEach((bell, j) => {
        const reach = bell.ringRadius + r
        const now = (ball.x - bell.x) ** 2 + (ball.y - bell.y) ** 2 <= reach * reach
        if (now && !flags[j]) rings++
        flags[j] = now
      })
      inside.set(ball.id, flags)
    }
    return rings
  })
}
