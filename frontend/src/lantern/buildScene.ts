/**
 * Builds the three.js machine from the Godot export (LANTERN_SCENE): one Object3D per node,
 * parented as in Godot, so the moving parts turn as groups. Godot primitives map to three.js
 * geometries (torus and prism need converting); every mesh gets its own material copy so the
 * view can animate one (a pocket floor, a lantern bulb) without changing the others.
 */
import {
  BoxGeometry,
  BufferGeometry,
  CanvasTexture,
  CylinderGeometry,
  DirectionalLight,
  DoubleSide,
  ExtrudeGeometry,
  Group,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Object3D,
  PlaneGeometry,
  PointLight,
  Shape,
  SphereGeometry,
  TorusGeometry,
  type Material,
} from 'three'
import { createEmitter, rgbaColor, type Emitter } from './particles'
import type { Geometry, Matrix, MaterialExport, NodeExport, SceneExport } from './sceneTypes'

/**
 * Godot light energy → three.js intensity. Godot and three.js measure light differently, so these
 * are tuned by eye (compare a screenshot with the Godot game).
 */
export const LIGHTING = { omni: 1.5, sun: 1, ambient: 1, emissive: 0.35, environment: 0.3, exposure: 0.9 }

/** Below this opacity a surface (the front glass) is only a faint tint: no highlights to haze the view. */
const TINT_ONLY_BELOW = 0.2

export interface LabelHandle {
  readonly mesh: Mesh
  setText(text: string, color: string): void
}

export interface MachineScene {
  readonly root: Group
  /** Every node by its Godot path, e.g. `Machine/Gear/GearBody`. */
  readonly byPath: ReadonlyMap<string, Object3D>
  readonly emitters: ReadonlyMap<string, Emitter>
  readonly labels: ReadonlyMap<string, LabelHandle>
}

/** Godot basis rows + origin → a three.js matrix. */
export function toMatrix4(m: Matrix): Matrix4 {
  return new Matrix4().set(m[0], m[1], m[2], m[9], m[3], m[4], m[5], m[10], m[6], m[7], m[8], m[11], 0, 0, 0, 1)
}

export function geometryFor(g: Geometry): BufferGeometry {
  switch (g.kind) {
    case 'box':
      return new BoxGeometry(g.size[0], g.size[1], g.size[2])
    case 'sphere': {
      const geo = new SphereGeometry(g.radius, 24, 16)
      if (g.height !== 2 * g.radius && g.radius > 0) geo.scale(1, g.height / (2 * g.radius), 1)
      return geo
    }
    case 'cylinder':
      return new CylinderGeometry(g.top, g.bottom, g.height, 24)
    case 'torus':
      // Godot: a ring around the y axis between inner and outer radius. three.js: around z.
      return new TorusGeometry((g.inner + g.outer) / 2, (g.outer - g.inner) / 2, 12, 40).rotateX(Math.PI / 2)
    case 'prism': {
      // Godot PrismMesh: triangle with its apex centred on top, extruded along z.
      const [x, y, z] = g.size
      const shape = new Shape()
      shape.moveTo(-x / 2, -y / 2)
      shape.lineTo(x / 2, -y / 2)
      shape.lineTo(0, y / 2)
      shape.closePath()
      return new ExtrudeGeometry(shape, { depth: z, bevelEnabled: false }).translate(0, 0, -z / 2)
    }
  }
}

export function materialFor(m: MaterialExport): Material {
  const color = rgbaColor(m.color)
  const transparent = m.transparent || m.color[3] < 1
  const common = { color, transparent, opacity: m.color[3], depthWrite: !transparent, side: transparent ? DoubleSide : undefined }
  if (m.unshaded || (transparent && m.color[3] < TINT_ONLY_BELOW)) return new MeshBasicMaterial(common)
  return new MeshStandardMaterial({
    ...common,
    metalness: m.metalness,
    roughness: m.roughness,
    emissive: m.emissive ? rgbaColor(m.emissive.color) : undefined,
    emissiveIntensity: m.emissive ? m.emissive.energy * LIGHTING.emissive : 0,
    // Only metal reflects the studio environment; on matte surfaces it would wash the dark board out.
    envMapIntensity: m.metalness,
  })
}

/** Godot Label3D: text in a plane facing +z, `fontSize × pixelSize` units tall. */
function makeLabel(spec: NonNullable<NodeExport['label']>): LabelHandle {
  const material = new MeshBasicMaterial({ transparent: true, depthWrite: false })
  const mesh = new Mesh(new PlaneGeometry(1, 1), material)
  const canvas = typeof document === 'undefined' ? null : document.createElement('canvas')
  const ctx = canvas?.getContext('2d') ?? null
  const setText = (text: string, color: string) => {
    if (!canvas || !ctx) return
    const font = `bold ${spec.fontSize}px "Cinzel", "Trajan Pro", Georgia, serif`
    ctx.font = font
    const pad = spec.outlineSize + 4
    canvas.width = Math.ceil(ctx.measureText(text).width + 2 * pad)
    canvas.height = Math.ceil(spec.fontSize * 1.3 + 2 * pad)
    ctx.font = font
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.lineJoin = 'round'
    if (spec.outlineSize > 0) {
      ctx.lineWidth = spec.outlineSize
      ctx.strokeStyle = '#000000'
      ctx.strokeText(text, canvas.width / 2, canvas.height / 2)
    }
    ctx.fillStyle = color
    ctx.fillText(text, canvas.width / 2, canvas.height / 2)
    material.map?.dispose()
    material.map = new CanvasTexture(canvas)
    material.map.colorSpace = 'srgb'
    material.needsUpdate = true
    mesh.scale.set(canvas.width * spec.pixelSize, canvas.height * spec.pixelSize, 1)
  }
  const [r, g, b] = spec.color
  const hex = `#${[r, g, b].map((c) => Math.round(c * 255).toString(16).padStart(2, '0')).join('')}`
  setText(spec.text, hex)
  return { mesh, setText }
}

export function buildMachineScene(scene: SceneExport): MachineScene {
  const root = new Group()
  root.name = 'Machine'
  const byPath = new Map<string, Object3D>()
  const emitters = new Map<string, Emitter>()
  const labels = new Map<string, LabelHandle>()
  const geometries = new Map<string, BufferGeometry>()
  const geometry = (g: Geometry) => {
    const key = JSON.stringify(g)
    let geo = geometries.get(key)
    if (!geo) {
      geo = geometryFor(g)
      geometries.set(key, geo)
    }
    return geo
  }

  for (const node of scene.nodes) {
    let obj: Object3D
    switch (node.kind) {
      case 'mesh': {
        const spec = node.mesh!
        obj = new Mesh(geometry(spec.geometry), materialFor(scene.materials[spec.material]))
        break
      }
      case 'omni': {
        const l = node.light!
        obj = new PointLight(rgbaColor(l.color), l.energy * LIGHTING.omni, l.range, 2)
        break
      }
      case 'directional': {
        const l = node.light!
        const sun = new DirectionalLight(rgbaColor(l.color), l.energy * LIGHTING.sun)
        sun.target.position.set(0, 0, -1) // Godot lights shine along their −z
        sun.add(sun.target)
        obj = sun
        break
      }
      case 'label': {
        const handle = makeLabel(node.label!)
        labels.set(node.path, handle)
        obj = new Group()
        obj.add(handle.mesh)
        break
      }
      case 'particles': {
        const emitter = createEmitter(node.particles!)
        emitters.set(node.path, emitter)
        obj = new Group()
        obj.add(emitter.points)
        break
      }
      default:
        obj = new Group()
    }
    obj.name = node.name
    obj.visible = node.visible
    toMatrix4(node.matrix).decompose(obj.position, obj.quaternion, obj.scale)
    const parent = node.parent === null ? root : byPath.get(node.parent)
    if (!parent) throw new Error(`scene node ${node.path} comes before its parent ${node.parent}`)
    parent.add(obj)
    byPath.set(node.path, obj)
  }
  return { root, byPath, emitters, labels }
}
