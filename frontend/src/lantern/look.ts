/**
 * What the machine should look like at a moment of play, ported from main.gd `_process` [1688]
 * and `update_pockets` [1123]. Pure: the renderer applies it (and smooths toward the targets,
 * as Godot's lerps do). Time comes from the physics tick, so a replay always looks the same.
 */
import { LANTERN_FALLS_CONFIG, scheduleOn, type MachineConfigV2 } from '@pachinko/physics'

export interface LookInput {
  /** Physics tick (120 per second). */
  readonly tick: number
  readonly storm: boolean
  /** Lanterns lit on the tower (calm skies). */
  readonly lanterns: number
}

export interface PocketLook {
  readonly text: string
  /** sRGB hex. */
  readonly color: string
  /** Storm: the slot is open and glows; calm: OUT. */
  readonly open: boolean
}

export interface Look {
  readonly breathing: boolean
  readonly casting: boolean
  readonly runeCharged: boolean
  /** Dragon head sway (radians) and bob (units). */
  readonly headTilt: number
  readonly headBob: number
  /** Targets the renderer eases toward. */
  readonly jaw: number
  readonly fireLight: number
  readonly orbGlow: number
  readonly wizardLight: number
  readonly runeGlow: number
  readonly hoardGlow: number
  /** Ring spin angles (radians), driven by time. */
  readonly portalSpin: number
  readonly runeSpin: number
  readonly pockets: readonly PocketLook[]
  /** One entry per tower lantern. */
  readonly lanternsOn: readonly boolean[]
  /** Storm weather: lightning flash 0–1 (deterministic per tick). */
  readonly lightning: number
}

/** main.gd make_resources: marble colours, calm (gold) and storm (teal). */
export const MARBLE_COLORS = { calm: '#E0A64B', storm: '#4CC3B2' } as const
/** main.gd: storm sky and ambient the weather drifts toward. */
export const STORM_SKY = { background: '#1A1030', ambient: '#7E6BC9' } as const
/** main.gd camera defaults: target, yaw, pitch, distance, field of view. */
export const CAMERA = { target: [0, 6, 0] as const, yaw: 0.35, pitch: 0.12, distance: 16, fov: 50 }

const POCKET_OPEN = '#CFE0FF'
const POCKET_OUT = '#5A6680'
const HOARD_LABEL = '#F3C77E'
/** Lightning: the storm is cut into 0.5 s slots; a slot strikes with this chance; a flash fades in 0.25 s. */
const LIGHTNING_SLOT_TICKS = 60
const LIGHTNING_CHANCE = 0.2
const LIGHTNING_FADE_TICKS = 30

/** Deterministic hash → [0, 1). */
export function hashUnit(n: number): number {
  let h = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b)
  h ^= h >>> 13
  h = Math.imul(h, 0xc2b2ae35)
  h ^= h >>> 16
  return (h >>> 0) / 2 ** 32
}

export function lightningAt(tick: number): number {
  const slot = Math.floor(tick / LIGHTNING_SLOT_TICKS)
  if (hashUnit(slot) >= LIGHTNING_CHANCE) return 0
  return Math.max(0, 1 - (tick - slot * LIGHTNING_SLOT_TICKS) / LIGHTNING_FADE_TICKS)
}

export function lookAt(input: LookInput, config: MachineConfigV2 = LANTERN_FALLS_CONFIG): Look {
  const { rules, layout } = config
  const s = layout.settings
  const t = input.tick / config.timing.tickHz
  const breathing = scheduleOn(input.storm ? rules.breathStorm : rules.breathCalm, input.tick)
  const casting = scheduleOn(rules.updraft, input.tick)
  const runeCharged = input.tick % rules.runePeriod < rules.runeChargedBelow
  const hoard = layout.hoardPocket
  return {
    breathing,
    casting,
    runeCharged,
    headTilt: Math.sin(t * 1.3) * 0.06,
    headBob: Math.sin(t * 1.3) * 0.03,
    jaw: breathing ? 0.45 : 0,
    fireLight: breathing ? 3 : 0,
    orbGlow: casting || input.storm ? 7 : 1.5,
    wizardLight: casting || input.storm ? 3 : 0.8,
    runeGlow: runeCharged ? 4 : 0.4,
    hoardGlow: input.storm ? 2.5 + Math.sin(t * 6) * 1.5 : 0.6 + Math.sin(t * 2) * 0.3,
    portalSpin: t * 2,
    runeSpin: t * 4,
    pockets: layout.pocketNames.map((_, i) =>
      i === hoard
        ? { text: 'HOARD', color: HOARD_LABEL, open: true }
        : input.storm
          ? { text: String(s.storm_pocket_values[i]), color: POCKET_OPEN, open: true }
          : { text: 'OUT', color: POCKET_OUT, open: false },
    ),
    lanternsOn: Array.from({ length: s.hoard_hits_for_storm }, (_, i) => input.storm || i < input.lanterns),
    lightning: input.storm ? lightningAt(input.tick) : 0,
  }
}
