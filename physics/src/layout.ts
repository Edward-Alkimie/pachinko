/**
 * Machine layout v2 ("Lantern Falls"): every solid, moving part and sensor of the machine
 * as 2D shapes, plus the tuning values the Godot prototype was saved with.
 *
 * The data itself is generated from the Godot project by `npm run export:layout`
 * (scripts/src/godot/exportLayout.ts) into `layouts/lanternFalls.ts`. It is plain numbers,
 * so building the machine needs no Math.sin / Math.cos.
 *
 * Units: Godot units (≈ metres) and seconds. Origin at the centre of the pocket floor,
 * x to the right, **y up** (same as Godot and three.js), so gravity is −y.
 * Shapes are the slice of each Godot collision shape through the marble plane (z = 0).
 */
import type { Vec2 } from './config'

export interface Circle {
  readonly kind: 'circle'
  readonly x: number
  readonly y: number
  readonly radius: number
}

export interface Box {
  readonly kind: 'box'
  /** Centre. */
  readonly x: number
  readonly y: number
  readonly halfWidth: number
  readonly halfHeight: number
  /** Rotation in radians, counter-clockwise. */
  readonly angle: number
}

export type Shape2D = Circle | Box

export interface Surface {
  readonly restitution: number
  readonly friction: number
}

/** A solid that never moves. Shapes are in board coordinates. */
export interface FixedPart {
  readonly name: string
  /** The draggable Godot piece it belongs to (`Pins`, `Dragon`, `SkyBridge`, ...). */
  readonly piece: string
  readonly surface: Surface
  readonly shapes: readonly Shape2D[]
}

/** A part that moves (gear, windmill rotor, golem arm). Shapes are relative to the body. */
export interface BodyPart extends FixedPart {
  readonly x: number
  readonly y: number
  /** Starting angle (radians); for golem arms also the rest angle the spring pulls back to. */
  readonly angle: number
  /** Dynamic bodies only (rotors, arms); `null` for the kinematic gear. */
  readonly mass: number | null
  readonly inertia: number | null
  /** Body's own damping plus the project default (Godot combines them). */
  readonly angularDamping: number
}

export interface Sensors {
  /** Rune ring on the sky bridge: a charged pass boosts the marble (+1 bonus). */
  readonly rune: Shape2D
  /** Sky jump landing: first landing per marble is +5 bonus. */
  readonly jump: Shape2D
  /** Wizard's portal entrance: teleports to `portalExit`, +2 bonus, Hoard pays double. */
  readonly portalIn: Shape2D
  /** Dragon's breath: pushes marbles left while breathing. */
  readonly breath: Shape2D
  /** Wizard's updraft: pushes marbles up while casting. */
  readonly updraft: Shape2D
  /** One per pocket, left to right. */
  readonly pockets: readonly Shape2D[]
}

/** The Godot `@export` values (main.gd defaults, overridden by what main.tscn saved). */
export interface GodotSettings {
  readonly gear_speed: number
  readonly magnet_pull: number
  readonly magnet_range: number
  readonly breath_force: number
  readonly updraft_force: number
  readonly use_magnets: boolean
  readonly windmill_spin: number
  readonly unstick_marbles: boolean
  readonly marble_bounce: number
  readonly pin_bounce: number
  readonly ramp_bounce: number
  readonly wall_bounce: number
  readonly gear_bounce: number
  readonly magnet_bounce: number
  readonly dragon_bounce: number
  readonly wizard_bounce: number
  readonly golem_bounce: number
  readonly pocket_bounce: number
  readonly starting_credits: number
  readonly max_bet: number
  readonly hoard_payout_x: number
  readonly storm_pocket_values: readonly number[]
  readonly storm_payout: number
  readonly hoard_hits_for_storm: number
  readonly storm_marbles: number
  readonly jackpot_seed: number
  readonly jackpot_feed: number
  readonly autofire_delay: number
  readonly max_marbles_in_play: number
  readonly marble_timeout: number
  readonly hoard_gap: number
  readonly golem_arm_angle: number
  readonly bottom_pin_rows: boolean
  readonly pin_spacing: number
  readonly launch_speed_min: number
  readonly launch_speed_max: number
  readonly twin_dragons_x: number
  readonly mirror_x: number
  readonly wings_x: number
  readonly staircase_x: number
  readonly full_moon_x: number
}

export interface MachineLayout {
  /** Where it was exported from, and SHA-256 (hex) of those files, to spot a stale export. */
  readonly source: { readonly scene: string; readonly script: string; readonly sha256: string }
  /** Godot's physics tick rate (`physics/common/physics_ticks_per_second`). */
  readonly tickHz: number
  readonly gravity: Vec2
  readonly marble: {
    readonly radius: number
    readonly mass: number
    readonly surface: Surface
    /** Godot adds the project default damping (0.1) to every body. */
    readonly linearDamping: number
    readonly angularDamping: number
  }
  readonly fixed: readonly FixedPart[]
  /** Kinematic: turned at `gear_speed` rad/s (clockwise). */
  readonly gears: readonly BodyPart[]
  /** Free-spinning rotors pinned at (x, y), no gravity. */
  readonly windmills: readonly BodyPart[]
  /** Golem arms: dynamic, pinned at (x, y), sprung back to `angle`. */
  readonly arms: readonly BodyPart[]
  readonly sensors: Sensors
  readonly launchPoint: Vec2
  readonly portalExit: Vec2
  /** Pocket labels, left to right (`HOARD` in the middle). */
  readonly pocketNames: readonly string[]
  readonly hoardPocket: number
  readonly settings: GodotSettings
}

function shapeProblems(where: string, s: Shape2D): string[] {
  const nums = s.kind === 'circle' ? [s.x, s.y, s.radius] : [s.x, s.y, s.halfWidth, s.halfHeight, s.angle]
  const out: string[] = []
  if (!nums.every(Number.isFinite)) out.push(`${where}: shape has a non-finite number`)
  if (s.kind === 'circle' && !(s.radius > 0)) out.push(`${where}: circle radius must be > 0`)
  if (s.kind === 'box' && !(s.halfWidth > 0 && s.halfHeight > 0)) out.push(`${where}: box size must be > 0`)
  return out
}

/** Sanity checks; returns problems (empty = OK). */
export function validateLayout(layout: MachineLayout): string[] {
  const problems: string[] = []
  const { marble, sensors, settings } = layout
  if (!(marble.radius > 0 && marble.mass > 0)) problems.push('marble radius and mass must be > 0')

  const parts = [...layout.fixed, ...layout.gears, ...layout.windmills, ...layout.arms]
  for (const p of parts) {
    if (p.shapes.length === 0) problems.push(`${p.name}: has no shapes`)
    for (const s of p.shapes) problems.push(...shapeProblems(p.name, s))
  }
  for (const p of [...layout.windmills, ...layout.arms]) {
    if (!(p.mass !== null && p.mass > 0 && p.inertia !== null && p.inertia > 0)) {
      problems.push(`${p.name}: a dynamic part needs mass and inertia > 0`)
    }
  }
  for (const name of ['rune', 'jump', 'portalIn', 'breath', 'updraft'] as const) {
    problems.push(...shapeProblems(`sensor ${name}`, sensors[name]))
  }
  sensors.pockets.forEach((s, i) => problems.push(...shapeProblems(`pocket ${i}`, s)))

  const pockets = sensors.pockets.length
  if (pockets === 0) problems.push('no pockets')
  if (layout.pocketNames.length !== pockets) problems.push('pocketNames must have one name per pocket')
  if (settings.storm_pocket_values.length !== pockets) problems.push('storm_pocket_values must have one value per pocket')
  if (!(Number.isInteger(layout.hoardPocket) && layout.hoardPocket >= 0 && layout.hoardPocket < pockets)) {
    problems.push('hoardPocket must be a pocket index')
  }
  if (!(settings.launch_speed_min > 0 && settings.launch_speed_max >= settings.launch_speed_min)) {
    problems.push('launch speed range must be 0 < min ≤ max')
  }

  // Launch point and portal exit sit inside the area the pockets span.
  const xs = sensors.pockets.map((s) => s.x)
  const left = Math.min(...xs) - 1
  const right = Math.max(...xs) + 1
  for (const [name, p] of [
    ['launchPoint', layout.launchPoint],
    ['portalExit', layout.portalExit],
  ] as const) {
    if (!(p.x > left && p.x < right && p.y > 0)) problems.push(`${name} is outside the machine`)
  }
  return problems
}
