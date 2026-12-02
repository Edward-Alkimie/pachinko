/**
 * Colours for the board canvas (kept in one place so the look is easy to change).
 * Sakura shrine pixel art (sakura-pachinko/ prototype): navy night face with star dots and a Mt Fuji
 * silhouette, vermilion lacquer frame with ink outlines, flat gold pins, black LCD displays.
 */
import type { Tier } from './payTable'

export const BOARD_COLORS = {
  /** Behind everything (shows only while the board is first drawn). */
  background: '#120e1e',
  /** Lacquered frame (the walls): vermilion, darker stripes, ink outline, gold trim. */
  lacquer: '#d9452b',
  lacquerDark: '#a8301e',
  ink: '#1a1414',
  gold: '#e8b84a',
  goldDark: '#a87a28',
  /** Board face (night sky) and its star dots. */
  face: '#1b1f3a',
  faceDot: '#232a4d',
  faceStar: '#2f3866',
  /** Mt Fuji silhouette on the face, with its snow cap. */
  fuji: '#232a4d',
  fujiSnow: '#2f3866',
  /** Flat gold pins with a dark pixel shadow. */
  pin: '#e8b84a',
  pinShadow: '#120e1e',
  /** Cream balls with an ink rim; the trail colour is an `r, g, b` triple so alpha can vary. */
  ball: '#f4ead2',
  ballRim: '#141012',
  ballLight: '#ffffff',
  trail: '244, 234, 210',
  launchZone: '#a87a28',
  /** Pocket wells (under the tier colour band) and labels. */
  pocketWell: '#120e1e',
  label: '#f4ecd8',
  /** LCD score displays at the top of the board. */
  display: '#120e1e',
  displayBorder: '#e8b84a',
  displayText: '#e8b84a',
  displayDim: '#8a5a3a',
  /** Landing sparks, as an `r, g, b` triple. */
  spark: '255, 210, 63',
} as const

/** Pocket colour per tier: indigo 小, vermilion 中, gold 大 (flat). */
export const TIER_COLORS: Readonly<Record<Tier, string>> = {
  small: '#4a7ad9',
  medium: '#d9452b',
  large: '#e8b84a',
}

/** Canvas fonts (loaded by index.html; the board redraws once they are ready). */
export const FONT_JP = '"DotGothic16", "Hiragino Sans", "Noto Sans JP", monospace'
export const FONT_DIGITS = '"VT323", ui-monospace, monospace'
