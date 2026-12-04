/**
 * Bell rings, for display and sound only (the 鈴 BELLS LCD, the bell lamps, the 大当たり CHANCE! banner and
 * its tune at CHANCE_RINGS), counted
 * like sakura-pachinko's `bellRings`: every time a ball enters a bell's ring. Bells never affect the
 * result or payout. Counted from the replay's recorded frames, so it replays identically.
 */
import type { Frame, MachineConfig } from '@pachinko/physics'

/** Rings in a round that light every lamp, show 大当たり CHANCE! and play the tune. */
export const CHANCE_RINGS = 10

/** True when the ring count reaches CHANCE_RINGS between two moments of playback (the tune cue). */
export function reachedChance(ringsBefore: number, ringsNow: number): boolean {
  return ringsBefore < CHANCE_RINGS && ringsNow >= CHANCE_RINGS
}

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
