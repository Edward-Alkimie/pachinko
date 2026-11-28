/**
 * Small CPU particle emitters (fire, updraft, sparkles, rain, marble trails), configured like
 * Godot's GPUParticles3D + ParticleProcessMaterial: `amount` particles over `lifetime`, launched
 * in a cone of `spread` degrees around `direction` at `velocity`, optionally from a box.
 * Particles live in the emitter's parent space. Cosmetic only (Math.random is fine here).
 */
import { AdditiveBlending, BufferAttribute, BufferGeometry, Color, Points, PointsMaterial, SRGBColorSpace, Vector3 } from 'three'
import type { NodeExport, Rgba } from './sceneTypes'

export type ParticleSpec = NonNullable<NodeExport['particles']>

export interface Emitter {
  readonly points: Points
  /** Emit continuously at amount / lifetime per second. */
  emitting: boolean
  /** Spawns `count` particles at a point (parent space), e.g. behind a marble. */
  burst(at: Vector3, count: number): void
  update(dt: number): void
  /** Live particles. */
  readonly alive: number
}

const HIDDEN = -1e4
/** Godot draws each particle as a sphere of `size` radius; a point sprite needs its diameter. */
const POINT_SCALE = 2.6

export function rgbaColor(c: Rgba): Color {
  return new Color().setRGB(c[0], c[1], c[2], SRGBColorSpace)
}

export function createEmitter(spec: ParticleSpec, random: () => number = Math.random): Emitter {
  const n = Math.max(1, Math.round(spec.amount))
  const pos = new Float32Array(n * 3).fill(HIDDEN)
  const vel = new Float32Array(n * 3)
  const age = new Float32Array(n).fill(Infinity)
  const geometry = new BufferGeometry()
  const attr = new BufferAttribute(pos, 3)
  geometry.setAttribute('position', attr)
  const material = new PointsMaterial({
    color: rgbaColor(spec.color),
    size: spec.size * POINT_SCALE * ((spec.scale[0] + spec.scale[1]) / 2),
    sizeAttenuation: true,
    transparent: true,
    opacity: 0.9,
    blending: AdditiveBlending,
    depthWrite: false,
  })
  const points = new Points(geometry, material)
  points.frustumCulled = false

  const dir = new Vector3(...spec.direction)
  if (dir.lengthSq() === 0) dir.set(0, 1, 0)
  dir.normalize()
  const side = Math.abs(dir.y) < 0.9 ? new Vector3(0, 1, 0) : new Vector3(1, 0, 0)
  const u = new Vector3().crossVectors(dir, side).normalize()
  const v = new Vector3().crossVectors(dir, u)
  const spreadRad = (spec.spread * Math.PI) / 180
  const rate = n / Math.max(0.01, spec.lifetime)
  let carry = 0
  let next = 0
  let alive = 0

  const spawn = (x: number, y: number, z: number) => {
    const i = next
    next = (next + 1) % n
    const theta = spreadRad * random()
    const phi = 2 * Math.PI * random()
    const speed = spec.velocity[0] + (spec.velocity[1] - spec.velocity[0]) * random()
    const st = Math.sin(theta)
    const d = new Vector3()
      .copy(dir)
      .multiplyScalar(Math.cos(theta))
      .addScaledVector(u, st * Math.cos(phi))
      .addScaledVector(v, st * Math.sin(phi))
    const box = spec.boxExtents
    pos[i * 3] = x + (box ? (2 * random() - 1) * box[0] : 0)
    pos[i * 3 + 1] = y + (box ? (2 * random() - 1) * box[1] : 0)
    pos[i * 3 + 2] = z + (box ? (2 * random() - 1) * box[2] : 0)
    vel[i * 3] = d.x * speed
    vel[i * 3 + 1] = d.y * speed
    vel[i * 3 + 2] = d.z * speed
    age[i] = 0
  }

  return {
    points,
    emitting: spec.emitting,
    get alive() {
      return alive
    },
    burst(at, count) {
      for (let k = 0; k < count; k++) spawn(at.x, at.y, at.z)
    },
    update(dt) {
      if (this.emitting) {
        carry += rate * dt
        while (carry >= 1) {
          spawn(0, 0, 0)
          carry -= 1
        }
      } else {
        carry = 0
      }
      const [gx, gy, gz] = spec.gravity
      alive = 0
      for (let i = 0; i < n; i++) {
        if (age[i] > spec.lifetime) {
          pos[i * 3 + 1] = HIDDEN
          continue
        }
        age[i] += dt
        vel[i * 3] += gx * dt
        vel[i * 3 + 1] += gy * dt
        vel[i * 3 + 2] += gz * dt
        pos[i * 3] += vel[i * 3] * dt
        pos[i * 3 + 1] += vel[i * 3 + 1] * dt
        pos[i * 3 + 2] += vel[i * 3 + 2] * dt
        alive++
      }
      attr.needsUpdate = true
    },
  }
}
