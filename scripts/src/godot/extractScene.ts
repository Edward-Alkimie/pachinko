/**
 * The look of the Lantern Falls machine, read from main.tscn for the three.js view
 * (frontend/src/lantern). Exported as a node tree, each node with its transform relative to
 * its parent, so moving parts (GearBody, Rotor, ArmLeft, Head, Jaw…) can be turned as one group.
 *
 * Kept: everything under `Machine` that is visual (meshes, lights, labels, particles, the
 * camera) and the groups on the way to them. Dropped: collision shapes and empty nodes.
 * Colours are Godot's (sRGB) values; the view tells three.js so.
 */
import { parseNumber, parseScene, parseSubResource, parseVector3, transformOf, unquote, type Resource, type SceneNode } from './tscn'

import type { Geometry, MaterialExport, NodeExport, Rgba, SceneExport } from '../../../frontend/src/lantern/sceneTypes'

export type { Geometry, MaterialExport, NodeExport, Rgba, SceneExport }

const MACHINE = 'Machine'
const VISUAL = new Set(['MeshInstance3D', 'OmniLight3D', 'DirectionalLight3D', 'Label3D', 'GPUParticles3D', 'Camera3D'])
const SPATIAL = new Set([...VISUAL, 'Node3D', 'StaticBody3D', 'RigidBody3D', 'AnimatableBody3D', 'Area3D', 'Marker3D'])

const r5 = (n: number) => Math.round(n * 1e5) / 1e5 || 0
const r4 = (n: number) => Math.round(n * 1e4) / 1e4 || 0
const vec = (raw: string | undefined, fallback: [number, number, number]) =>
  (raw === undefined ? fallback : parseVector3(raw)).map(r5) as [number, number, number]

export function parseColor(raw: string | undefined, fallback: Rgba = [1, 1, 1, 1]): Rgba {
  if (raw === undefined) return fallback
  const m = /^\s*Color\(([^)]*)\)\s*$/.exec(raw)
  if (!m) throw new Error(`expected Color(...), got ${raw}`)
  const v = m[1].split(',').map(parseNumber)
  if (v.length !== 3 && v.length !== 4) throw new Error(`Color needs 3 or 4 values: ${raw}`)
  return [r4(v[0]), r4(v[1]), r4(v[2]), r4(v[3] ?? 1)]
}

function num(props: Readonly<Record<string, string>>, key: string, fallback: number): number {
  return props[key] === undefined ? fallback : r5(parseNumber(props[key]))
}

/** Godot mesh resource → geometry, with Godot's default sizes. */
export function geometryOf(res: Resource, where: string): Geometry {
  const p = res.props
  switch (res.type) {
    case 'BoxMesh':
      return { kind: 'box', size: vec(p.size, [1, 1, 1]) }
    case 'SphereMesh':
      return { kind: 'sphere', radius: num(p, 'radius', 0.5), height: num(p, 'height', 1) }
    case 'CylinderMesh':
      return { kind: 'cylinder', top: num(p, 'top_radius', 0.5), bottom: num(p, 'bottom_radius', 0.5), height: num(p, 'height', 2) }
    case 'TorusMesh':
      return { kind: 'torus', inner: num(p, 'inner_radius', 0.5), outer: num(p, 'outer_radius', 1) }
    case 'PrismMesh':
      return { kind: 'prism', size: vec(p.size, [1, 1, 1]) }
    default:
      throw new Error(`${where}: unsupported mesh ${res.type}`)
  }
}

/** StandardMaterial3D → material, with Godot's defaults (white, metallic 0, roughness 1). */
export function materialOf(res: Resource): MaterialExport {
  const p = res.props
  const glows = p.emission_enabled === 'true'
  return {
    color: parseColor(p.albedo_color),
    metalness: num(p, 'metallic', 0),
    roughness: num(p, 'roughness', 1),
    emissive: glows ? { color: parseColor(p.emission, [0, 0, 0, 1]), energy: num(p, 'emission_energy_multiplier', 1) } : null,
    transparent: p.transparency !== undefined && p.transparency !== '0',
    unshaded: p.shading_mode === '0',
  }
}

export function extractScene(sceneText: string, source: SceneExport['source']): SceneExport {
  const scene = parseScene(sceneText)
  const res = (raw: string | undefined, where: string): Resource => {
    if (raw === undefined) throw new Error(`${where}: missing resource`)
    const r = scene.resources.get(parseSubResource(raw))
    if (!r) throw new Error(`${where}: unknown resource ${raw}`)
    return r
  }
  const inMachine = (n: SceneNode) => n.path === MACHINE || n.path.startsWith(`${MACHINE}/`)

  // Keep visual nodes and every ancestor on the way to one.
  const keep = new Set<string>()
  for (const n of scene.nodes) {
    if (!inMachine(n) || !VISUAL.has(n.type)) continue
    for (let p: string = n.path; p !== MACHINE && p !== ''; p = p.slice(0, Math.max(0, p.lastIndexOf('/')))) keep.add(p)
  }

  const materialIndex = new Map<string, number>()
  const materials: MaterialExport[] = []
  const materialFor = (raw: string | undefined, where: string) => {
    const id = raw === undefined ? '' : parseSubResource(raw)
    let i = materialIndex.get(id)
    if (i === undefined) {
      i = materials.length
      materials.push(materialOf(res(raw, where)))
      materialIndex.set(id, i)
    }
    return i
  }

  const nodes: NodeExport[] = []
  for (const n of scene.nodes) {
    if (!keep.has(n.path) || !SPATIAL.has(n.type)) continue
    const t = transformOf(n)
    const base = {
      path: n.path,
      parent: n.parent === MACHINE ? null : n.parent,
      name: n.name,
      matrix: [...t.basis.flat(), ...t.origin].map(r5),
      visible: n.props.visible !== 'false',
    }
    const p = n.props
    switch (n.type) {
      case 'MeshInstance3D':
        nodes.push({
          ...base,
          kind: 'mesh',
          mesh: {
            geometry: geometryOf(res(p.mesh, n.path), n.path),
            material: materialFor(p.material_override, n.path),
            castShadow: p.cast_shadow !== '0',
          },
        })
        break
      case 'OmniLight3D':
      case 'DirectionalLight3D':
        nodes.push({
          ...base,
          kind: n.type === 'OmniLight3D' ? 'omni' : 'directional',
          light: {
            color: parseColor(p.light_color),
            energy: num(p, 'light_energy', 1),
            range: num(p, 'omni_range', 5),
            shadow: p.shadow_enabled === 'true',
          },
        })
        break
      case 'Label3D':
        nodes.push({
          ...base,
          kind: 'label',
          label: {
            text: p.text === undefined ? '' : unquote(p.text),
            fontSize: num(p, 'font_size', 32),
            pixelSize: num(p, 'pixel_size', 0.005),
            color: parseColor(p.modulate),
            outlineSize: num(p, 'outline_size', 12),
          },
        })
        break
      case 'GPUParticles3D': {
        const pm = res(p.process_material, n.path).props
        const draw = res(p.draw_pass_1, n.path)
        nodes.push({
          ...base,
          kind: 'particles',
          particles: {
            amount: num(p, 'amount', 8),
            lifetime: num(p, 'lifetime', 1),
            emitting: p.emitting !== 'false',
            direction: vec(pm.direction, [1, 0, 0]),
            spread: num(pm, 'spread', 45),
            velocity: [num(pm, 'initial_velocity_min', 0), num(pm, 'initial_velocity_max', 0)],
            gravity: vec(pm.gravity, [0, -9.8, 0]),
            scale: [num(pm, 'scale_min', 1), num(pm, 'scale_max', 1)],
            color: parseColor(pm.color),
            boxExtents: pm.emission_box_extents === undefined ? null : vec(pm.emission_box_extents, [1, 1, 1]),
            size: num(draw.props, 'radius', 0.5),
          },
        })
        break
      }
      case 'Camera3D':
        nodes.push({ ...base, kind: 'camera', camera: { fov: num(p, 'fov', 75) } })
        break
      default:
        nodes.push({ ...base, kind: 'group' })
    }
  }

  const envNode = scene.nodes.find((n) => inMachine(n) && n.type === 'WorldEnvironment')
  const env = envNode ? res(envNode.props.environment, envNode.path).props : {}
  return {
    source,
    environment: {
      background: parseColor(env.background_color, [0, 0, 0, 1]),
      ambient: { color: parseColor(env.ambient_light_color, [0, 0, 0, 1]), energy: num(env, 'ambient_light_energy', 1) },
      glow: { enabled: env.glow_enabled === 'true', intensity: num(env, 'glow_intensity', 0.8), bloom: num(env, 'glow_bloom', 0) },
    },
    materials,
    nodes,
  }
}
