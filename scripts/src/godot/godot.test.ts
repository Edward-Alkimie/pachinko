import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { LANTERN_FALLS } from '@pachinko/physics'
import { extractLayout, readProject, sliceShape, surfaceFor, type GodotFiles } from './extractLayout'
import { sourceHash, toSource } from './exportLayout'
import { extractScene, geometryOf, materialOf, parseColor } from './extractScene'
import { LANTERN_SCENE } from '../../../frontend/src/lantern/scene.generated'
import { parseConsts, parseExports, stripComment } from './gdscript'
import { IDENTITY, compose, globalTransforms, parseHeader, parseLiteral, parseScene, type Resource, type Transform } from './tscn'

/** Turns the local y axis onto world z (how main.gd lays pins and the gear hub flat). */
const ROTATE_X_90: Transform['basis'] = [
  [1, 0, 0],
  [0, 0, -1],
  [0, 1, 0],
]
const at = (x: number, y: number, z = 0, basis: Transform['basis'] = IDENTITY.basis): Transform => ({
  basis,
  origin: [x, y, z],
})
const cylinder: Resource = { type: 'CylinderShape3D', props: { radius: '0.035', height: '0.98' } }

describe('tscn reader', () => {
  it('splits section headers, including arrays', () => {
    expect(parseHeader('[node name="Gear" type="Node3D" parent="Machine" groups=["gears", "x"]]')).toEqual({
      kind: 'node',
      attrs: { name: '"Gear"', type: '"Node3D"', parent: '"Machine"', groups: '["gears", "x"]' },
    })
  })

  it('builds node paths and joins multi-line values', () => {
    const scene = parseScene(
      [
        '[sub_resource type="BoxShape3D" id="b1"]',
        'size = Vector3(1, 2, 3)',
        '[node name="Main" type="Node3D"]',
        'tags = [1,',
        '  2]',
        '[node name="Machine" type="Node3D" parent="."]',
        '[node name="Pins" type="Node3D" parent="Machine"]',
      ].join('\n'),
    )
    expect(scene.nodes.map((n) => n.path)).toEqual(['', 'Machine', 'Machine/Pins'])
    expect(scene.nodes[0].props.tags).toBe('[1,\n  2]')
    expect(scene.resources.get('b1')).toEqual({ type: 'BoxShape3D', props: { size: 'Vector3(1, 2, 3)' } })
  })

  it('composes transforms parent-first', () => {
    const t = compose(at(1, 2), at(0.5, 0, 0, ROTATE_X_90))
    expect(t.origin).toEqual([1.5, 2, 0])
    expect(t.basis).toEqual(ROTATE_X_90)
    const scene = parseScene(
      '[node name="A" type="Node3D"]\ntransform = Transform3D(1, 0, 0, 0, 1, 0, 0, 0, 1, 1, 0, 0)\n' +
        '[node name="B" type="Node3D" parent="."]\ntransform = Transform3D(1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 2, 0)',
    )
    expect(globalTransforms(scene).get('B')?.origin).toEqual([1, 2, 0])
  })

  it('reads literals, including typed arrays', () => {
    expect(parseLiteral('Array[int]([2, 3, 5])')).toEqual([2, 3, 5])
    expect(parseLiteral('true')).toBe(true)
    expect(parseLiteral('0.25')).toBe(0.25)
  })
})

describe('gdscript reader', () => {
  const script = [
    '@export_range(0.0, 6.0, 0.1) var gear_speed := 1.7',
    '@export var use_magnets := false:  # setter follows',
    '@export var storm_pocket_values: Array[int] = [2, 3, 5]',
    '@export_tool_button("Build", "Node3D") var build_button = bake_machine',
    'const BALL_R := 0.12',
    'const POCKET_NAMES := ["1", "HOARD"]',
    'const GEAR_CENTER := Vector2(0.3, 4.6)',
  ].join('\n')

  it('reads @export defaults, including @export_range (regression)', () => {
    expect(parseExports(script)).toEqual({ gear_speed: 1.7, use_magnets: false, storm_pocket_values: [2, 3, 5] })
  })

  it('reads literal constants and skips the rest', () => {
    expect(parseConsts(script)).toEqual({ BALL_R: 0.12, POCKET_NAMES: ['1', 'HOARD'] })
  })

  it('strips comments but not # inside strings', () => {
    expect(stripComment('mat(Color("#E0A64B")) # gold')).toBe('mat(Color("#E0A64B"))')
  })
})

describe('sliceShape', () => {
  it('turns a pin (cylinder along z) into a circle', () => {
    expect(sliceShape(cylinder, at(1, 2, 0, ROTATE_X_90), 0, 'pin')).toEqual({ kind: 'circle', x: 1, y: 2, radius: 0.035 })
  })

  it('turns an upright cylinder into a box along its axis', () => {
    const tower: Resource = { type: 'CylinderShape3D', props: { radius: '0.45', height: '4.6' } }
    expect(sliceShape(tower, at(-3.45, 3.65), 0, 'tower')).toEqual({
      kind: 'box',
      x: -3.45,
      y: 3.65,
      halfWidth: 2.3,
      halfHeight: 0.45,
      angle: 1.5708,
    })
  })

  it('cuts spheres off-centre and skips shapes that miss the plane', () => {
    const sphere: Resource = { type: 'SphereShape3D', props: { radius: '0.5' } }
    expect(sliceShape(sphere, at(0, 0, 0.3), 0, 's')).toEqual({ kind: 'circle', x: 0, y: 0, radius: 0.4 })
    const backBoard: Resource = { type: 'BoxShape3D', props: { size: 'Vector3(8.4, 12.6, 0.2)' } }
    expect(sliceShape(backBoard, at(0, 6, -0.6), 0, 'back')).toBeNull()
  })

  it('refuses shapes tilted out of the plane', () => {
    const tilted = at(0, 0, 0, [
      [1, 0, 0],
      [0, 0.8, -0.6],
      [0, 0.6, 0.8],
    ])
    expect(() => sliceShape({ type: 'BoxShape3D', props: {} }, tilted, 0, 'ramp')).toThrow(/tilted/)
  })
})

describe('surfaces and project settings', () => {
  it('follows main.gd bounce_for', () => {
    const s = LANTERN_FALLS.settings
    expect(surfaceFor('BottomPins', s)).toEqual({ restitution: s.pin_bounce, friction: 0.1 })
    expect(surfaceFor('SkyBridge', s)).toEqual({ restitution: s.ramp_bounce, friction: 0.3 })
    expect(surfaceFor('Cabinet', s).restitution).toBe(s.wall_bounce)
  })

  it('uses Godot defaults for what project.godot leaves out', () => {
    expect(readProject('[physics]\ncommon/physics_ticks_per_second=120\n')).toEqual({
      tickHz: 120,
      gravity: 9.8,
      linearDamp: 0.1,
      angularDamp: 0.1,
    })
  })
})

describe('scene reader', () => {
  it('reads colours, meshes and materials with Godot defaults', () => {
    expect(parseColor('Color(1, 0.5, 0.25, 1)')).toEqual([1, 0.5, 0.25, 1])
    expect(parseColor(undefined)).toEqual([1, 1, 1, 1])
    expect(geometryOf({ type: 'CylinderMesh', props: { height: '0.98' } }, 'pin')).toEqual({
      kind: 'cylinder',
      top: 0.5,
      bottom: 0.5,
      height: 0.98,
    })
    expect(() => geometryOf({ type: 'CapsuleMesh', props: {} }, 'x')).toThrow(/unsupported/)
    expect(
      materialOf({
        type: 'StandardMaterial3D',
        props: { albedo_color: 'Color(1, 0, 0, 0.5)', emission_enabled: 'true', emission: 'Color(1, 1, 0, 1)', transparency: '1' },
      }),
    ).toEqual({
      color: [1, 0, 0, 0.5],
      metalness: 0,
      roughness: 1,
      emissive: { color: [1, 1, 0, 1], energy: 1 },
      transparent: true,
      unshaded: false,
    })
  })

  it('keeps visual nodes and their parents, drops collision shapes', () => {
    const scene = extractScene(
      [
        '[sub_resource type="BoxMesh" id="m"]',
        '[sub_resource type="StandardMaterial3D" id="mat"]',
        '[sub_resource type="BoxShape3D" id="s"]',
        '[node name="Main" type="Node3D"]',
        '[node name="Machine" type="Node3D" parent="."]',
        '[node name="Part" type="StaticBody3D" parent="Machine"]',
        '[node name="Shape" type="CollisionShape3D" parent="Machine/Part"]',
        'shape = SubResource("s")',
        '[node name="Look" type="MeshInstance3D" parent="Machine/Part"]',
        'mesh = SubResource("m")',
        'material_override = SubResource("mat")',
        '[node name="Empty" type="Node3D" parent="Machine"]',
      ].join('\n'),
      { scene: 'x', sha256: 'y' },
    )
    expect(scene.nodes.map((n) => [n.path, n.kind, n.parent])).toEqual([
      ['Machine/Part', 'group', null],
      ['Machine/Part/Look', 'mesh', 'Machine/Part'],
    ])
    expect(scene.materials).toHaveLength(1)
  })
})

describe('toSource', () => {
  it('keeps short values on one line', () => {
    expect(toSource({ a: [1, 2], b: 'x' })).toBe('{ a: [1, 2], b: "x" }')
  })
})

// The real Godot project (not in every checkout: skipped when absent).
const PROJECT = fileURLToPath(new URL('../../../godot/lantern-falls-v3/', import.meta.url))
const hasProject = existsSync(`${PROJECT}main.tscn`)

describe.runIf(hasProject)('Lantern Falls export', () => {
  const read = (f: string) => (hasProject ? readFileSync(`${PROJECT}${f}`, 'utf8') : '')
  const files: GodotFiles = { scene: read('main.tscn'), script: read('main.gd'), project: read('project.godot') }

  it('physics/src/layouts/lanternFalls.ts is up to date (run `npm run export:layout` if not)', () => {
    const { layout } = extractLayout(files, LANTERN_FALLS.source)
    expect(sourceHash(files)).toBe(LANTERN_FALLS.source.sha256)
    expect(layout).toEqual(LANTERN_FALLS)
  })

  it('keeps the settings saved on Main over the main.gd defaults', () => {
    const { settings } = extractLayout(files, LANTERN_FALLS.source).layout
    expect(settings.gear_speed).toBe(1.4) // main.gd says 1.7, main.tscn saved 1.4
    expect(settings.magnet_range).toBe(1.3) // not saved: main.gd default
  })

  it('frontend/src/lantern/scene.generated.ts is up to date (run `npm run export:layout` if not)', () => {
    expect(extractScene(files.scene, LANTERN_SCENE.source)).toEqual(LANTERN_SCENE)
    expect(LANTERN_SCENE.source.sha256).toBe(LANTERN_FALLS.source.sha256)
  })

  it('exports every mesh, light, label and particle system of the machine', () => {
    const count = (kind: string) => LANTERN_SCENE.nodes.filter((n) => n.kind === kind).length
    expect([count('mesh'), count('omni'), count('directional'), count('label'), count('particles')]).toEqual([505, 11, 1, 9, 4])
  })

  it('has a scene group for every moving physics part, so the view can turn it', () => {
    const paths = new Set(LANTERN_SCENE.nodes.map((n) => n.path))
    const parts = [...LANTERN_FALLS.gears, ...LANTERN_FALLS.windmills, ...LANTERN_FALLS.arms]
    for (const p of parts) expect(paths.has(`Machine/${p.piece}/${p.name}`), `${p.piece}/${p.name}`).toBe(true)
    expect(paths.has('Machine/Dragon/Head/Jaw')).toBe(true)
  })

  it('skips only the back board and the glass', () => {
    expect(extractLayout(files, LANTERN_FALLS.source).skipped).toEqual(['Cabinet/BackBoard', 'Cabinet/Glass'])
  })
})
