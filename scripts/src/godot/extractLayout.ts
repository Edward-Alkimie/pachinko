/**
 * Turns the Lantern Falls Godot project into a 2D `MachineLayout`.
 *
 * - Every collision shape under `Machine` is sliced through the marble plane (z = 0):
 *   pins and the gear hub (cylinders along z) become circles, the tower (an upright
 *   cylinder) becomes a box, spheres become circles. Shapes that miss the plane
 *   (back board, glass) are skipped.
 * - Surfaces follow main.gd `bounce_for` / `apply_bounce`: the bounce slider of the piece,
 *   friction 0.3 on the sky bridge and 0.1 elsewhere; marbles use `marble_bounce`, 0.25.
 * - Settings are main.gd's `@export` defaults, overridden by what main.tscn saved on Main.
 */
import type {
  BodyPart,
  FixedPart,
  GodotSettings,
  MachineLayout,
  Shape2D,
  Surface,
} from '@pachinko/physics'
import { parseConsts, parseExports, type Literal } from './gdscript'
import {
  axis,
  globalTransforms,
  parseLiteral,
  parseNumber,
  parseScene,
  parseVector3,
  transformOf,
  type Resource,
  type Scene,
  type SceneNode,
  type Transform,
  type Vec3,
} from './tscn'

export interface GodotFiles {
  /** main.tscn */
  readonly scene: string
  /** main.gd */
  readonly script: string
  /** project.godot */
  readonly project: string
}

export interface Extracted {
  readonly layout: MachineLayout
  /** Bodies with no shape in the marble plane, e.g. `Cabinet/BackBoard`. */
  readonly skipped: readonly string[]
}

type SettingType = 'number' | 'boolean' | 'numbers'

/** Every setting the layout carries, with its type (the compiler keeps this complete). */
const SETTING_TYPES: Record<keyof GodotSettings, SettingType> = {
  gear_speed: 'number',
  magnet_pull: 'number',
  magnet_range: 'number',
  breath_force: 'number',
  updraft_force: 'number',
  use_magnets: 'boolean',
  windmill_spin: 'number',
  unstick_marbles: 'boolean',
  marble_bounce: 'number',
  pin_bounce: 'number',
  ramp_bounce: 'number',
  wall_bounce: 'number',
  gear_bounce: 'number',
  magnet_bounce: 'number',
  dragon_bounce: 'number',
  wizard_bounce: 'number',
  golem_bounce: 'number',
  pocket_bounce: 'number',
  starting_credits: 'number',
  max_bet: 'number',
  hoard_payout_x: 'number',
  storm_pocket_values: 'numbers',
  storm_payout: 'number',
  hoard_hits_for_storm: 'number',
  storm_marbles: 'number',
  jackpot_seed: 'number',
  jackpot_feed: 'number',
  autofire_delay: 'number',
  max_marbles_in_play: 'number',
  marble_timeout: 'number',
  hoard_gap: 'number',
  golem_arm_angle: 'number',
  bottom_pin_rows: 'boolean',
  pin_spacing: 'number',
  launch_speed_min: 'number',
  launch_speed_max: 'number',
  twin_dragons_x: 'number',
  mirror_x: 'number',
  wings_x: 'number',
  staircase_x: 'number',
  full_moon_x: 'number',
}

const MACHINE = 'Machine'
const BODY_TYPES = new Set(['StaticBody3D', 'AnimatableBody3D', 'RigidBody3D'])
/** Godot's built-in defaults when project.godot does not set them. */
const GODOT_DEFAULTS = { tickHz: 60, gravity: 9.8, linearDamp: 0.1, angularDamp: 0.1 }
const MARBLE_FRICTION = 0.25 // main.gd make_resources
const DAMP_MODE_REPLACE = '1'
const EPS = 1e-4

/** Rounds to 5 decimals (drops Godot's single-precision noise such as 11.6499994) and turns −0 into 0. */
export function r5(n: number): number {
  return Math.round(n * 1e5) / 1e5 || 0
}

function len(v: Vec3): number {
  return Math.hypot(v[0], v[1], v[2])
}

/** How closely the vector points along ±z (1 = exactly, 0 = lies in the xy plane). */
function alongZ(v: Vec3): number {
  return Math.abs(v[2]) / len(v)
}

function circle(x: number, y: number, radius: number): Shape2D {
  return { kind: 'circle', x: r5(x), y: r5(y), radius: r5(radius) }
}

function box(x: number, y: number, halfWidth: number, halfHeight: number, angle: number): Shape2D {
  return { kind: 'box', x: r5(x), y: r5(y), halfWidth: r5(halfWidth), halfHeight: r5(halfHeight), angle: r5(angle) }
}

function num(res: Resource, key: string, fallback: number): number {
  return res.props[key] === undefined ? fallback : parseNumber(res.props[key])
}

/**
 * The 2D cross-section of a collision shape placed by `t`, cut by the plane z = `zPlane`
 * of `t`'s parent space; `null` when the shape does not reach that plane.
 */
export function sliceShape(res: Resource, t: Transform, zPlane: number, where: string): Shape2D | null {
  const axes = [axis(t, 0), axis(t, 1), axis(t, 2)] as const
  const [cx, cy] = t.origin
  const cz = t.origin[2] - zPlane
  switch (res.type) {
    case 'SphereShape3D': {
      const r = num(res, 'radius', 0.5) * len(axes[0])
      return Math.abs(cz) >= r ? null : circle(cx, cy, Math.sqrt(r * r - cz * cz))
    }
    case 'BoxShape3D': {
      const size = res.props.size ? parseVector3(res.props.size) : ([1, 1, 1] as const)
      const k = axes.findIndex((a) => alongZ(a) > 1 - EPS)
      const inPlane = [0, 1, 2].filter((i) => i !== k)
      if (k < 0 || inPlane.some((i) => alongZ(axes[i]) > EPS)) {
        throw new Error(`${where}: box is tilted out of the marble plane`)
      }
      if (Math.abs(cz) >= (size[k] / 2) * len(axes[k])) return null
      const [i, j] = inPlane
      return box(
        cx,
        cy,
        (size[i] / 2) * len(axes[i]),
        (size[j] / 2) * len(axes[j]),
        Math.atan2(axes[i][1], axes[i][0]),
      )
    }
    case 'CylinderShape3D': {
      const r = num(res, 'radius', 0.5) * len(axes[0])
      const h = num(res, 'height', 2) * len(axes[1])
      const up = axes[1]
      if (alongZ(up) > 1 - EPS) return Math.abs(cz) >= h / 2 ? null : circle(cx, cy, r)
      if (alongZ(up) < EPS) {
        if (Math.abs(cz) >= r) return null
        return box(cx, cy, h / 2, Math.sqrt(r * r - cz * cz), Math.atan2(up[1], up[0]))
      }
      throw new Error(`${where}: cylinder is tilted out of the marble plane`)
    }
    default:
      throw new Error(`${where}: unsupported collision shape ${res.type}`)
  }
}

/** main.gd `bounce_for` + `apply_bounce`. */
export function surfaceFor(piece: string, s: GodotSettings): Surface {
  const bounce = piece.startsWith('Pins') || piece.startsWith('BottomPins')
    ? s.pin_bounce
    : piece.startsWith('SkyBridge')
      ? s.ramp_bounce
      : piece.startsWith('Gear')
        ? s.gear_bounce
        : piece.startsWith('Magnet') || piece.startsWith('Windmill')
          ? s.magnet_bounce
          : piece.startsWith('Dragon')
            ? s.dragon_bounce
            : piece.startsWith('Wizard')
              ? s.wizard_bounce
              : piece.startsWith('Golem')
                ? s.golem_bounce
                : piece.startsWith('Pockets')
                  ? s.pocket_bounce
                  : s.wall_bounce
  return { restitution: bounce, friction: piece.startsWith('SkyBridge') ? 0.3 : 0.1 }
}

function checkType(key: string, value: Literal | undefined, type: SettingType): void {
  const ok =
    type === 'numbers'
      ? Array.isArray(value) && value.every((v) => typeof v === 'number')
      : typeof value === type
  if (!ok) throw new Error(`setting ${key}: expected ${type}, got ${JSON.stringify(value)}`)
}

export function readSettings(scene: Scene, script: string): GodotSettings {
  const defaults = parseExports(script)
  const root = scene.nodes.find((n) => n.parent === null)
  if (!root) throw new Error('scene has no root node')
  const out: Record<string, Literal> = {}
  for (const [key, type] of Object.entries(SETTING_TYPES)) {
    const saved = root.props[key]
    const value = saved === undefined ? defaults[key] : parseLiteral(saved)
    checkType(key, value, type)
    out[key] = value as Literal
  }
  return out as unknown as GodotSettings
}

/** `[physics]` values from project.godot, with Godot's defaults. */
export function readProject(project: string): typeof GODOT_DEFAULTS {
  const values: Record<string, string> = {}
  let section = ''
  for (const line of project.split(/\r?\n/)) {
    const header = /^\[(\w+)\]/.exec(line)
    if (header) section = header[1]
    const m = /^([\w/]+)=(.*)$/.exec(line)
    if (m && section === 'physics') values[m[1]] = m[2].trim()
  }
  const pick = (key: string, fallback: number) => (values[key] === undefined ? fallback : parseNumber(values[key]))
  return {
    tickHz: pick('common/physics_ticks_per_second', GODOT_DEFAULTS.tickHz),
    gravity: pick('3d/default_gravity', GODOT_DEFAULTS.gravity),
    linearDamp: pick('3d/default_linear_damp', GODOT_DEFAULTS.linearDamp),
    angularDamp: pick('3d/default_angular_damp', GODOT_DEFAULTS.angularDamp),
  }
}

function constant<T extends Literal>(consts: Record<string, Literal>, name: string, check: (v: Literal) => boolean): T {
  const v = consts[name]
  if (v === undefined || !check(v)) throw new Error(`main.gd: const ${name} missing or of the wrong type`)
  return v as T
}

export function extractLayout(files: GodotFiles, source: MachineLayout['source']): Extracted {
  const scene = parseScene(files.scene)
  const world = globalTransforms(scene)
  const settings = readSettings(scene, files.script)
  const project = readProject(files.project)
  const consts = parseConsts(files.script)
  const ballR = constant<number>(consts, 'BALL_R', (v) => typeof v === 'number')
  const marbleMass = constant<number>(consts, 'MARBLE_MASS', (v) => typeof v === 'number')
  const pocketNames = constant<string[]>(consts, 'POCKET_NAMES', (v) => Array.isArray(v) && v.every((s) => typeof s === 'string'))
  const hoard = constant<number>(consts, 'HOARD', (v) => typeof v === 'number')

  const children = new Map<string, SceneNode[]>()
  for (const n of scene.nodes) {
    if (n.parent === null) continue
    const list = children.get(n.parent) ?? []
    list.push(n)
    children.set(n.parent, list)
  }
  const resourceOf = (shapeNode: SceneNode): Resource => {
    const id = /SubResource\("([^"]+)"\)/.exec(shapeNode.props.shape ?? '')?.[1]
    const res = id === undefined ? undefined : scene.resources.get(id)
    if (!res) throw new Error(`${shapeNode.path}: collision shape has no shape resource`)
    return res
  }
  const shapeNodesOf = (body: SceneNode) =>
    (children.get(body.path) ?? []).filter((c) => c.type === 'CollisionShape3D' && c.props.disabled !== 'true')
  const pieceOf = (n: SceneNode) => n.path.split('/')[1]
  const worldOf = (n: SceneNode) => {
    const t = world.get(n.path)
    if (!t) throw new Error(`no transform for ${n.path}`)
    return t
  }

  const fixed: FixedPart[] = []
  const gears: BodyPart[] = []
  const windmills: BodyPart[] = []
  const arms: BodyPart[] = []
  const skipped: string[] = []
  const unnamed = new Map<string, number>()

  for (const body of scene.nodes) {
    if (!body.path.startsWith(`${MACHINE}/`) || !BODY_TYPES.has(body.type)) continue
    const piece = pieceOf(body)
    let name = body.name
    if (name.startsWith('@')) {
      const k = unnamed.get(piece) ?? 0
      unnamed.set(piece, k + 1)
      name = `${piece}${k}`
    }
    const surface = surfaceFor(piece, settings)
    const where = body.path.slice(MACHINE.length + 1)

    if (body.type === 'StaticBody3D') {
      const shapes = shapeNodesOf(body)
        .map((c) => sliceShape(resourceOf(c), worldOf(c), 0, c.path))
        .filter((s): s is Shape2D => s !== null)
      if (shapes.length === 0) skipped.push(where)
      else fixed.push({ name, piece, surface, shapes })
      continue
    }

    // Moving parts: shapes relative to the body, which must only turn about z.
    const bt = worldOf(body)
    if (alongZ(axis(bt, 2)) < 1 - EPS) throw new Error(`${where}: moving part is tilted out of the marble plane`)
    const shapes = shapeNodesOf(body)
      .map((c) => sliceShape(resourceOf(c), transformOf(c), -bt.origin[2], c.path))
      .filter((s): s is Shape2D => s !== null)
    const dynamic = body.type === 'RigidBody3D'
    const ownDamp = body.props.angular_damp === undefined ? 0 : parseNumber(body.props.angular_damp)
    const replace = body.props.angular_damp_mode === DAMP_MODE_REPLACE
    const part: BodyPart = {
      name,
      piece,
      surface,
      shapes,
      x: r5(bt.origin[0]),
      y: r5(bt.origin[1]),
      angle: r5(Math.atan2(bt.basis[1][0], bt.basis[0][0])),
      mass: dynamic ? r5(body.props.mass === undefined ? 1 : parseNumber(body.props.mass)) : null,
      inertia: dynamic && body.props.inertia ? r5(parseVector3(body.props.inertia)[2]) : null,
      angularDamping: r5(dynamic ? (replace ? ownDamp : ownDamp + project.angularDamp) : 0),
    }
    if (shapes.length === 0) throw new Error(`${where}: moving part has no shape in the marble plane`)
    if (!dynamic) gears.push(part)
    else if (body.groups.includes('golem_arms')) arms.push(part)
    else if (piece.startsWith('Windmill')) windmills.push(part)
    else throw new Error(`${where}: unknown moving part (not a windmill rotor or golem arm)`)
  }

  const machineNodes = scene.nodes.filter((n) => n.path.startsWith(`${MACHINE}/`))
  const node = (name: string, type?: string) => {
    const found = machineNodes.filter((n) => n.name === name && (type === undefined || n.type === type))
    if (found.length !== 1) throw new Error(`expected one ${type ?? 'node'} named ${name}, found ${found.length}`)
    return found[0]
  }
  const sensor = (name: string): Shape2D => {
    const area = node(name, 'Area3D')
    const shapes = shapeNodesOf(area)
      .map((c) => sliceShape(resourceOf(c), worldOf(c), 0, c.path))
      .filter((s): s is Shape2D => s !== null)
    if (shapes.length !== 1) throw new Error(`${name}: expected one shape in the marble plane, found ${shapes.length}`)
    return shapes[0]
  }
  const point = (name: string) => {
    const o = worldOf(node(name)).origin
    return { x: r5(o[0]), y: r5(o[1]) }
  }
  const pockets = pocketNames.map((_, i) => sensor(`Pocket${i}`))

  const layout: MachineLayout = {
    source,
    tickHz: project.tickHz,
    gravity: { x: 0, y: r5(-project.gravity) },
    marble: {
      radius: ballR,
      mass: marbleMass,
      surface: { restitution: settings.marble_bounce, friction: MARBLE_FRICTION },
      linearDamping: project.linearDamp,
      angularDamping: project.angularDamp,
    },
    fixed,
    gears,
    windmills,
    arms,
    sensors: {
      rune: sensor('RuneArea'),
      jump: sensor('JumpArea'),
      portalIn: sensor('PortalArea'),
      breath: sensor('BreathArea'),
      updraft: sensor('UpdraftArea'),
      pockets,
    },
    launchPoint: point('LaunchPoint'),
    portalExit: point('PortalOut'),
    pocketNames,
    hoardPocket: hoard,
    settings,
  }
  return { layout, skipped }
}
