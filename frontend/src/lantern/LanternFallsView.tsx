/**
 * The Lantern Falls machine in three.js: the Godot scene (LANTERN_SCENE) with glow, lit by its
 * own lights, moved by physics v2 frames. Each animation frame it calls `read()` for the latest
 * physics frame (the arcade's live machine, or a recorded round), then applies `lookAt` for the
 * dragon, wizard, runes, pockets, lanterns and storm weather. Drag to orbit, wheel to zoom, C to reset.
 *
 * Loaded lazily (three.js is large): `const View = lazy(() => import('./LanternFallsView'))`.
 */
import { useEffect, useRef, useState } from 'react'
import {
  ACESFilmicToneMapping,
  AmbientLight,
  Color,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  PerspectiveCamera,
  PMREMGenerator,
  PointLight,
  Scene,
  SphereGeometry,
  SRGBColorSpace,
  Vector2,
  Vector3,
  WebGLRenderer,
  type DirectionalLight,
  type Object3D,
} from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js'
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js'
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js'
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js'
import { LANTERN_FALLS, LANTERN_FALLS_CONFIG, type FrameV2 } from '@pachinko/physics'
import { LIGHTING, buildMachineScene } from './buildScene'
import { CAMERA, MARBLE_COLORS, STORM_SKY, lookAt } from './look'
import { createEmitter, rgbaColor } from './particles'
import { LANTERN_SCENE } from './scene.generated'

export interface ViewInput {
  /** Latest physics frame; `null` before anything has run. */
  readonly frame: FrameV2 | null
  /** Lanterns lit on the tower. */
  readonly lanterns: number
}

export interface LanternFallsViewProps {
  readonly read: () => ViewInput
}

const MAX_MARBLES = 64
const OPEN_FLOOR = { color: '#2A3E6E', emissive: '#6FA8FF', energy: 1.2 } // main.gd open_mat
const OUT_FLOOR = { color: '#141B2C', emissive: '#000000', energy: 0 } // main.gd out_mat
const STORM_LIGHT_COLOR = '#CFE0FF'
/** Glow (bloom): Godot's glow is subtler than UnrealBloom at the same number. */
const BLOOM = { strength: 0.15, radius: 0.2, threshold: 1 }
/** Half the cabinet (title included) the camera must fit, around the camera target. */
const FIT = { halfWidth: 4.9, halfHeight: 7.8 }

/** Eases `from` toward `to` like Godot's lerp(a, b, delta * rate). */
const ease = (from: number, to: number, rate: number, dt: number) => from + (to - from) * Math.min(1, rate * dt)

function cameraPosition(yaw: number, pitch: number, distance: number): Vector3 {
  const [tx, ty, tz] = CAMERA.target
  return new Vector3(
    tx + Math.sin(yaw) * Math.cos(pitch) * distance,
    ty + Math.sin(pitch) * distance,
    tz + Math.cos(yaw) * Math.cos(pitch) * distance,
  )
}

export default function LanternFallsView({ read }: LanternFallsViewProps) {
  const host = useRef<HTMLDivElement>(null)
  const readRef = useRef(read)
  const [failed, setFailed] = useState<string | null>(null)

  useEffect(() => {
    readRef.current = read
  }, [read])

  useEffect(() => {
    const el = host.current
    if (!el) return
    let renderer: WebGLRenderer
    try {
      renderer = new WebGLRenderer({ antialias: true })
    } catch {
      setFailed('This browser cannot show the 3D machine (WebGL is unavailable).')
      return
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    renderer.toneMapping = ACESFilmicToneMapping
    renderer.toneMappingExposure = LIGHTING.exposure
    renderer.outputColorSpace = SRGBColorSpace
    el.appendChild(renderer.domElement)

    const env = LANTERN_SCENE.environment
    const calmSky = rgbaColor(env.background)
    const calmAmbient = rgbaColor(env.ambient.color)
    const stormSky = new Color(STORM_SKY.background)
    const stormAmbient = new Color(STORM_SKY.ambient)
    const scene = new Scene()
    scene.background = calmSky.clone()
    // Something for metal to reflect (Godot lights metal from its environment; three.js needs a map).
    const pmrem = new PMREMGenerator(renderer)
    const environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture
    scene.environment = environment
    scene.environmentIntensity = LIGHTING.environment
    const ambient = new AmbientLight(calmAmbient.clone(), env.ambient.energy * LIGHTING.ambient)
    scene.add(ambient)

    const machine = buildMachineScene(LANTERN_SCENE)
    scene.add(machine.root)
    const at = (path: string) => machine.byPath.get(path)
    const byName = (name: string) => [...machine.byPath].find(([p]) => p.endsWith(`/${name}`))?.[1]
    const standard = (o: Object3D | undefined) => (o instanceof Mesh ? (o.material as MeshStandardMaterial) : null)

    // Moving parts, in physics frame order.
    const partGroup = (p: { piece: string; name: string }) => at(`Machine/${p.piece}/${p.name}`)
    const gears = LANTERN_FALLS.gears.map(partGroup)
    const windmills = LANTERN_FALLS.windmills.map(partGroup)
    const arms = LANTERN_FALLS.arms.map(partGroup)

    // Animated pieces (main.gd bind_machine).
    const head = at('Machine/Dragon/Head')
    const headY = head?.position.y ?? 0
    const jaw = at('Machine/Dragon/Head/Jaw')
    const fire = machine.emitters.get('Machine/Dragon/Fire')
    const fireLight = at('Machine/Dragon/FireLight') as PointLight | undefined
    const updraft = machine.emitters.get('Machine/Wizard/UpdraftFX')
    const orb = standard(byName('Orb'))
    const wizardLight = at('Machine/Wizard/OrbLight') as PointLight | undefined
    const portalRings = [at('Machine/PortalIn/Ring'), at('Machine/PortalOut/Ring')]
    const runeRing = byName('RuneRing')
    const rune = standard(runeRing)
    const hoardFloor = standard(at('Machine/Pockets/HoardFloor'))
    const floors = LANTERN_FALLS.pocketNames.map((_, i) => standard(at(`Machine/Pockets/Floor${i}`)))
    const pocketLabels = LANTERN_FALLS.pocketNames.map((_, i) => machine.labels.get(`Machine/Pockets/Label${i}`))
    const shownLabel = pocketLabels.map(() => '')
    const lanternCount = LANTERN_FALLS_CONFIG.layout.settings.hoard_hits_for_storm
    const bulbs = Array.from({ length: lanternCount }, (_, i) => standard(at(`Machine/Wizard/Tower/Lantern${i}/Bulb`)))
    const glows = Array.from({ length: lanternCount }, (_, i) => at(`Machine/Wizard/Tower/Lantern${i}/Glow`) as PointLight | undefined)
    const sun = at('Machine/Lighting/Sun') as DirectionalLight | undefined
    const sunBase = sun?.intensity ?? 1

    // Runtime-only pieces (main.gd build_runtime_fx): rain and the storm light.
    const rain = createEmitter({
      amount: 600, lifetime: 1.1, emitting: false, direction: [-0.25, -1, 0], spread: 4, velocity: [11, 15],
      gravity: [0, 0, 0], scale: [0.5, 1.2], color: [0.62, 0.78, 1, 1], boxExtents: [5, 0.2, 0.45], size: 0.018,
    })
    rain.points.position.set(0, 12, 0)
    scene.add(rain.points)
    const stormLight = new PointLight(new Color(STORM_LIGHT_COLOR), 0, 25, 2)
    stormLight.position.set(0, 11.5, 3)
    scene.add(stormLight)

    // Marbles: gold in calm skies, teal when launched in a storm (main.gd spawn_marble).
    const marbleGeo = new SphereGeometry(LANTERN_FALLS.marble.radius, 24, 16)
    const marbleMesh = (hex: string) => {
      const c = new Color(hex)
      const m = new InstancedMesh(
        marbleGeo,
        new MeshStandardMaterial({ color: c, metalness: 0.9, roughness: 0.2, emissive: c, emissiveIntensity: 0.25 }),
        MAX_MARBLES,
      )
      m.count = 0
      m.frustumCulled = false
      scene.add(m)
      return m
    }
    const marbles = { calm: marbleMesh(MARBLE_COLORS.calm), storm: marbleMesh(MARBLE_COLORS.storm) }
    const trail = (hex: string) => {
      const c = new Color(hex)
      const e = createEmitter({
        amount: 800, lifetime: 0.4, emitting: false, direction: [0, 0, 1], spread: 180, velocity: [0.05, 0.2],
        gravity: [0, 0, 0], scale: [0.5, 1.2], color: [c.r, c.g, c.b, 1], boxExtents: null, size: 0.02,
      })
      scene.add(e.points)
      return e
    }
    const trails = { calm: trail(MARBLE_COLORS.calm), storm: trail(MARBLE_COLORS.storm) }
    const marbleLook = new Map<number, 'calm' | 'storm'>()

    const camera = new PerspectiveCamera(CAMERA.fov, 1, 0.1, 200)
    const home = cameraPosition(CAMERA.yaw, CAMERA.pitch, CAMERA.distance)
    camera.position.copy(home)
    let moved = false // the player has orbited: resizing keeps their view
    const controls = new OrbitControls(camera, renderer.domElement)
    controls.addEventListener('start', () => {
      moved = true
    })
    controls.target.set(...CAMERA.target)
    controls.enableDamping = true
    controls.minDistance = 5
    controls.maxDistance = 30
    controls.update()

    const composer = new EffectComposer(renderer)
    composer.addPass(new RenderPass(scene, camera))
    const bloom = new UnrealBloomPass(
      new Vector2(1, 1),
      env.glow.enabled ? env.glow.intensity * BLOOM.strength : 0,
      BLOOM.radius,
      BLOOM.threshold,
    )
    composer.addPass(bloom)
    composer.addPass(new OutputPass())

    const resize = () => {
      const w = Math.max(1, el.clientWidth)
      const h = Math.max(1, el.clientHeight)
      renderer.setSize(w, h)
      composer.setSize(w, h)
      camera.aspect = w / h
      camera.updateProjectionMatrix()
      // Back off until the whole cabinet fits (tall windows need more distance than Godot's 16:9).
      const tan = Math.tan((CAMERA.fov * Math.PI) / 360)
      const fit = Math.max(CAMERA.distance, FIT.halfHeight / tan, FIT.halfWidth / (tan * camera.aspect))
      home.copy(cameraPosition(CAMERA.yaw, CAMERA.pitch, fit))
      if (!moved) camera.position.copy(home)
    }
    resize()
    const observer = new ResizeObserver(resize)
    observer.observe(el)

    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== 'c' || e.target instanceof HTMLInputElement) return
      camera.position.copy(home)
      controls.target.set(...CAMERA.target)
      controls.update()
      moved = false
    }
    window.addEventListener('keydown', onKey)

    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
    const m4 = new Matrix4()
    const tmp = new Vector3()
    let last = performance.now()
    let raf = 0
    let lastTick = 0
    let lastRuneSpin = 0
    let lastPortalSpin = 0

    const frameLoop = (now: number) => {
      raf = requestAnimationFrame(frameLoop)
      const dt = Math.min(0.1, (now - last) / 1000)
      last = now
      const { frame, lanterns } = readRef.current()
      const tick = frame?.tick ?? lastTick
      const storm = frame?.storm ?? false
      const look = lookAt({ tick, storm, lanterns })

      if (frame) {
        frame.gears.forEach((a, i) => gears[i]?.rotation.set(0, 0, a))
        frame.windmills.forEach((a, i) => windmills[i]?.rotation.set(0, 0, a))
        frame.arms.forEach((a, i) => arms[i]?.rotation.set(0, 0, a))
        const counts = { calm: 0, storm: 0 }
        const seen = new Set<number>()
        for (const b of frame.balls) {
          seen.add(b.id)
          let kind = marbleLook.get(b.id)
          if (!kind) {
            kind = storm ? 'storm' : 'calm'
            marbleLook.set(b.id, kind)
          }
          const mesh = marbles[kind]
          if (counts[kind] < MAX_MARBLES) mesh.setMatrixAt(counts[kind]++, m4.makeTranslation(b.x, b.y, 0))
          if (!reduced && tick !== lastTick) trails[kind].burst(tmp.set(b.x, b.y, 0), 1)
        }
        for (const id of marbleLook.keys()) if (!seen.has(id)) marbleLook.delete(id)
        for (const kind of ['calm', 'storm'] as const) {
          marbles[kind].count = counts[kind]
          marbles[kind].instanceMatrix.needsUpdate = true
        }
      }

      // Dragon (breath), wizard (updraft, orb), runes and portals.
      if (head) {
        head.rotation.z = look.headTilt
        head.position.y = headY + look.headBob
      }
      if (jaw) jaw.rotation.z = ease(jaw.rotation.z, look.jaw, 8, dt)
      if (fire) fire.emitting = look.breathing
      if (fireLight) fireLight.intensity = ease(fireLight.intensity, look.fireLight * LIGHTING.omni, 6, dt)
      if (updraft) updraft.emitting = look.casting
      if (orb) orb.emissiveIntensity = ease(orb.emissiveIntensity, look.orbGlow * LIGHTING.emissive, 5, dt)
      if (wizardLight) wizardLight.intensity = look.wizardLight * LIGHTING.omni
      for (const ring of portalRings) ring?.rotateY(look.portalSpin - lastPortalSpin)
      runeRing?.rotateY(look.runeSpin - lastRuneSpin)
      lastPortalSpin = look.portalSpin
      lastRuneSpin = look.runeSpin
      if (rune) rune.emissiveIntensity = look.runeGlow * LIGHTING.emissive

      // Pockets: OUT in calm skies, open and glowing in a storm; the HOARD always pulses.
      if (hoardFloor) hoardFloor.emissiveIntensity = look.hoardGlow * LIGHTING.emissive
      look.pockets.forEach((p, i) => {
        const floor = floors[i]
        if (floor) {
          const f = p.open ? OPEN_FLOOR : OUT_FLOOR
          floor.color.set(f.color)
          floor.emissive.set(f.emissive)
          floor.emissiveIntensity = f.energy * LIGHTING.emissive
        }
        const key = `${p.text}|${p.color}`
        if (shownLabel[i] !== key) {
          pocketLabels[i]?.setText(p.text, p.color)
          shownLabel[i] = key
        }
      })
      look.lanternsOn.forEach((on, i) => {
        const bulb = bulbs[i]
        if (bulb) bulb.emissiveIntensity = (on ? 6 : 0.05) * LIGHTING.emissive
        const glow = glows[i]
        if (glow) glow.intensity = on ? 1.4 * LIGHTING.omni : 0
      })

      // Weather.
      const sky = scene.background as Color
      sky.lerp(storm ? stormSky : calmSky, Math.min(1, 1.5 * dt))
      ambient.color.lerp(storm ? stormAmbient : calmAmbient, Math.min(1, 1.5 * dt))
      const flash = reduced ? 0 : look.lightning
      stormLight.intensity = flash * 12 * LIGHTING.omni
      if (sun) sun.intensity = storm ? (0.5 + flash * 3) * LIGHTING.sun : ease(sun.intensity, sunBase, 2, dt)
      rain.emitting = storm && !reduced

      for (const e of machine.emitters.values()) e.update(dt)
      rain.update(dt)
      trails.calm.update(dt)
      trails.storm.update(dt)
      controls.update()
      composer.render()
      lastTick = tick
    }
    raf = requestAnimationFrame(frameLoop)

    return () => {
      cancelAnimationFrame(raf)
      observer.disconnect()
      window.removeEventListener('keydown', onKey)
      controls.dispose()
      environment.dispose()
      pmrem.dispose()
      composer.dispose()
      renderer.dispose()
      renderer.domElement.remove()
    }
  }, [])

  return (
    <div className="lantern-view" ref={host} aria-label="Lantern Falls machine">
      {failed && <p className="lantern-view-failed">{failed}</p>}
    </div>
  )
}
