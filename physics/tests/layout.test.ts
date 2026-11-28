import { describe, expect, it } from 'vitest'
import { LANTERN_FALLS, validateLayout, type MachineLayout } from '../src/index'

describe('LANTERN_FALLS layout', () => {
  it('passes validation', () => {
    expect(validateLayout(LANTERN_FALLS)).toEqual([])
  })

  it('has the Godot machine: 7 pockets with the HOARD in the middle, gear, windmills, golem arms', () => {
    expect(LANTERN_FALLS.pocketNames).toEqual(['1', '3', '5', 'HOARD', '5', '3', '1'])
    expect(LANTERN_FALLS.hoardPocket).toBe(3)
    expect(LANTERN_FALLS.gears.map((g) => [g.x, g.y])).toEqual([[0.3, 4.6]]) // main.gd GEAR_CENTER
    expect(LANTERN_FALLS.windmills.map((w) => [w.x, w.y])).toEqual([
      [-1.35, 3.6],
      [1.5, 3.5],
    ]) // main.gd WINDMILLS
    expect(LANTERN_FALLS.arms.map((a) => a.name)).toEqual(['ArmLeft', 'ArmRight'])
    expect(LANTERN_FALLS.portalExit).toEqual({ x: -1.5, y: 8 }) // main.gd PORTAL_OUT
  })

  it('uses Godot coordinates: y up, gravity down, 120 Hz', () => {
    expect(LANTERN_FALLS.gravity).toEqual({ x: 0, y: -9.8 })
    expect(LANTERN_FALLS.tickHz).toBe(120)
    expect(LANTERN_FALLS.launchPoint.y).toBeGreaterThan(LANTERN_FALLS.sensors.pockets[0].y)
  })
})

describe('validateLayout', () => {
  it('reports broken layouts', () => {
    const broken: MachineLayout = {
      ...LANTERN_FALLS,
      pocketNames: ['only one'],
      hoardPocket: 9,
      launchPoint: { x: 99, y: 5 },
      fixed: [{ name: 'Bad', piece: 'Pins', surface: { restitution: 0, friction: 0 }, shapes: [] }],
    }
    const problems = validateLayout(broken)
    expect(problems).toContain('Bad: has no shapes')
    expect(problems).toContain('pocketNames must have one name per pocket')
    expect(problems).toContain('hoardPocket must be a pocket index')
    expect(problems).toContain('launchPoint is outside the machine')
  })
})
