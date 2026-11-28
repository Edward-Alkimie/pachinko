import { describe, expect, it } from 'vitest'
import { Box3, Mesh, MeshBasicMaterial, MeshStandardMaterial, PointLight, Vector3 } from 'three'
import { LANTERN_FALLS, LANTERN_FALLS_CONFIG } from '@pachinko/physics'
import { LIGHTING, buildMachineScene, geometryFor, materialFor, toMatrix4 } from './buildScene'
import { hashUnit, lightningAt, lookAt } from './look'
import { createEmitter } from './particles'
import { LANTERN_SCENE } from './scene.generated'

describe('lookAt (main.gd _process, from the physics tick)', () => {
  it('breathes and casts on the same tick schedules as the physics', () => {
    const { rules } = LANTERN_FALLS_CONFIG
    expect(lookAt({ tick: 481, storm: false, lanterns: 0 }).breathing).toBe(true)
    expect(lookAt({ tick: 479, storm: false, lanterns: 0 }).breathing).toBe(false)
    expect(lookAt({ tick: 193, storm: true, lanterns: 0 }).breathing).toBe(true) // storm: every 3 s
    expect(lookAt({ tick: 601 - rules.updraft.offset, storm: false, lanterns: 0 }).casting).toBe(true)
    const calm = lookAt({ tick: 481, storm: false, lanterns: 0 })
    expect([calm.jaw, calm.fireLight]).toEqual([0.45, 3])
  })

  it('labels pockets OUT in calm skies and with their values in a storm', () => {
    expect(lookAt({ tick: 1, storm: false, lanterns: 0 }).pockets.map((p) => p.text)).toEqual([
      'OUT', 'OUT', 'OUT', 'HOARD', 'OUT', 'OUT', 'OUT',
    ])
    const storm = lookAt({ tick: 1, storm: true, lanterns: 0 })
    expect(storm.pockets.map((p) => p.text)).toEqual(['2', '3', '5', 'HOARD', '5', '3', '2'])
    expect(storm.pockets.every((p) => p.open)).toBe(true)
  })

  it('lights one lantern per HOARD hit, all of them in a storm', () => {
    expect(lookAt({ tick: 1, storm: false, lanterns: 2 }).lanternsOn).toEqual([true, true, false, false])
    expect(lookAt({ tick: 1, storm: true, lanterns: 0 }).lanternsOn).toEqual([true, true, true, true])
  })

  it('flashes lightning only in a storm, the same way on every replay', () => {
    expect(lookAt({ tick: 100, storm: false, lanterns: 0 }).lightning).toBe(0)
    const flashes = Array.from({ length: 6000 }, (_, t) => lightningAt(t)).filter((l) => l === 1).length
    expect(flashes).toBeGreaterThan(10) // ~ one strike every 2.5 s over 50 s
    expect(lightningAt(1234)).toBe(lightningAt(1234))
    expect(hashUnit(7)).toBeGreaterThanOrEqual(0)
    expect(hashUnit(7)).toBeLessThan(1)
  })
})

describe('geometry and material conversion', () => {
  it('turns a Godot torus (ring around y) into a three.js ring in the xz plane', () => {
    const geo = geometryFor({ kind: 'torus', inner: 0.24, outer: 0.3 })
    geo.computeBoundingBox()
    const size = geo.boundingBox!.getSize(new Vector3())
    expect(size.x).toBeCloseTo(0.6, 2)
    expect(size.z).toBeCloseTo(0.6, 2)
    expect(size.y).toBeCloseTo(0.06, 2)
  })

  it('turns a Godot prism into a centred triangular prism', () => {
    const geo = geometryFor({ kind: 'prism', size: [1.2, 1.7, 0.04] })
    geo.computeBoundingBox()
    const box = geo.boundingBox!
    expect(box.min.toArray().map((v) => +v.toFixed(3))).toEqual([-0.6, -0.85, -0.02])
    expect(box.max.toArray().map((v) => +v.toFixed(3))).toEqual([0.6, 0.85, 0.02])
  })

  it('uses unlit materials for Godot unshaded ones and keeps emission', () => {
    expect(materialFor({ color: [1, 0, 0, 1], metalness: 0, roughness: 1, emissive: null, transparent: false, unshaded: true })).toBeInstanceOf(
      MeshBasicMaterial,
    )
    const glow = materialFor({
      color: [1, 1, 1, 0.5],
      metalness: 0.2,
      roughness: 0.1,
      emissive: { color: [0, 1, 0, 1], energy: 3 },
      transparent: true,
      unshaded: false,
    }) as MeshStandardMaterial
    expect(glow.emissiveIntensity).toBeCloseTo(3 * LIGHTING.emissive)
    expect(glow.transparent).toBe(true)
    expect(glow.opacity).toBe(0.5)
    expect(glow.envMapIntensity).toBe(0.2) // reflects the environment only as much as it is metal
  })

  it('draws near-invisible glass as a flat tint, so it cannot haze the view with highlights', () => {
    const glass = materialFor({ color: [0.75, 0.91, 1, 0.07], metalness: 0, roughness: 0.05, emissive: null, transparent: true, unshaded: false })
    expect(glass).toBeInstanceOf(MeshBasicMaterial)
    expect(glass.opacity).toBe(0.07)
  })

  it('reads Godot matrices as rows', () => {
    const p = new Vector3().setFromMatrixPosition(toMatrix4([1, 0, 0, 0, 1, 0, 0, 0, 1, 2, 3, 4]))
    expect(p.toArray()).toEqual([2, 3, 4])
  })
})

describe('buildMachineScene (the real Godot export)', () => {
  const machine = buildMachineScene(LANTERN_SCENE)
  machine.root.updateMatrixWorld(true)

  it('creates every node, parented as in Godot', () => {
    expect(machine.byPath.size).toBe(LANTERN_SCENE.nodes.length)
    let meshes = 0
    machine.root.traverse((o) => {
      if (o instanceof Mesh && !(o.material instanceof MeshBasicMaterial && o.material.map === null && o.geometry.type === 'PlaneGeometry')) meshes++
    })
    expect(meshes).toBeGreaterThanOrEqual(505)
    expect(machine.byPath.get('Machine/Dragon/Head/Jaw')?.parent).toBe(machine.byPath.get('Machine/Dragon/Head'))
    expect([...machine.emitters.keys()].sort()).toEqual(
      ['Machine/Dragon/Fire', 'Machine/PortalIn/Sparkles', 'Machine/PortalOut/Sparkles', 'Machine/Wizard/UpdraftFX'],
    )
    expect(machine.labels.size).toBe(9)
    expect([...machine.root.children].length).toBeGreaterThan(5)
  })

  it('has a group for each moving physics part, sitting where the physics puts it', () => {
    for (const p of [...LANTERN_FALLS.gears, ...LANTERN_FALLS.windmills, ...LANTERN_FALLS.arms]) {
      const obj = machine.byPath.get(`Machine/${p.piece}/${p.name}`)
      expect(obj, p.name).toBeDefined()
      const at = new Vector3().setFromMatrixPosition(obj!.matrixWorld)
      expect(at.x).toBeCloseTo(p.x, 3)
      expect(at.y).toBeCloseTo(p.y, 3)
    }
  })

  it('places the pins where the physics has them (the visual and the collider agree)', () => {
    const pin = LANTERN_FALLS.fixed.find((f) => f.name === 'Pin0')!
    const obj = machine.byPath.get('Machine/Pins/Pin0')!
    const box = new Box3().setFromObject(obj)
    const centre = box.getCenter(new Vector3())
    expect(centre.x).toBeCloseTo(pin.shapes[0].x, 2)
    expect(centre.y).toBeCloseTo(pin.shapes[0].y, 2)
  })

  it('turns Godot lights into point lights', () => {
    const fire = machine.byPath.get('Machine/Dragon/FireLight')
    expect(fire).toBeInstanceOf(PointLight)
    expect((fire as PointLight).distance).toBe(3.5)
  })
})

describe('createEmitter', () => {
  it('keeps about amount particles alive while emitting, none after it stops', () => {
    const e = createEmitter(
      {
        amount: 90,
        lifetime: 0.5,
        emitting: true,
        direction: [-1, 0, 0],
        spread: 14,
        velocity: [3.5, 6],
        gravity: [0, 0, 0],
        scale: [0.5, 1.2],
        color: [1, 0.6, 0.2, 1],
        boxExtents: null,
        size: 0.05,
      },
      () => 0.5,
    )
    for (let i = 0; i < 120; i++) e.update(1 / 60)
    expect(e.alive).toBeGreaterThan(70)
    e.emitting = false
    for (let i = 0; i < 60; i++) e.update(1 / 60)
    expect(e.alive).toBe(0)
    e.burst(new Vector3(1, 2, 3), 5)
    e.update(0.01)
    expect(e.alive).toBe(5)
  })
})
