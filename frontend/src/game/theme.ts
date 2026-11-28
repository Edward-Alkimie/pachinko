/**
 * Colours for the board canvas (kept in one place so the look is easy to change).
 * Classic Japanese parlour: dark wood cabinet, red lacquer frame with gold trim, ivory face, brass pins.
 */
import type { Tier } from './payTable'

export const BOARD_COLORS = {
  /** Cabinet wood around everything. */
  background: '#2a160c',
  /** Lacquered frame (the walls) and its gold trim. */
  lacquer: '#9e1b1b',
  lacquerDark: '#5e0d0d',
  gold: '#d4a537',
  /** Board face and its faint wave (seigaiha) pattern. */
  face: '#f7eed6',
  faceEdge: '#e3cfa0',
  pattern: 'rgba(158, 27, 27, 0.07)',
  /** Brass pins. */
  pin: '#b8902f',
  pinLight: '#fff1b8',
  pinShadow: 'rgba(60, 30, 10, 0.3)',
  /** Chrome balls; the trail colour is an `r, g, b` triple so alpha can vary. */
  ball: '#b9bec8',
  ballLight: '#ffffff',
  ballDark: '#4d525c',
  trail: '200, 205, 215',
  launchZone: '#b8902f',
  /** Pocket labels (on the tier colour). */
  label: '#fff8e6',
  labelShadow: 'rgba(0, 0, 0, 0.45)',
  /** Score displays at the top of the board. */
  display: '#1b0d07',
  displayBorder: '#d4a537',
  displayText: '#ffd36b',
  displayDim: '#a5793a',
  /** Landing sparks, as an `r, g, b` triple. */
  spark: '255, 214, 102',
} as const

/** Pocket colour per tier: indigo 小, vermilion 中, gold 大. */
export const TIER_COLORS: Readonly<Record<Tier, string>> = {
  small: '#34497f',
  medium: '#c8402b',
  large: '#d4a537',
}
