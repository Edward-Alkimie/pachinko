/**
 * runRoundV2: one Lantern Falls round (docs/SPEC.md §8.2–8.4).
 *
 * Tick loop, `now` = number of the tick being simulated (1, 2, …):
 *   1. launch the next ball if it is due and fewer than maxInPlay marbles are in play
 *   2. drive the moving parts (gear angle, windmill and golem-arm torques), then per marble in
 *      ball-id order: breath / updraft pushes, unstick nudge, timeout or fell-out → lost
 *   3. world.step()
 *   4. per marble in ball-id order: rune, sky jump, portal, pocket (landing → storm state)
 * Pushes are impulses (force · dt). Randomness comes only from each ball's stream.
 */
import RAPIER from '@dimforge/rapier2d-deterministic-compat'
import type { Vec2 } from '../config'
import type { Shape2D, Surface } from '../layout'
import { physicsReady, type BallPosition } from '../runRound'
import { SEED_BYTES } from '../seed'
import { scheduleOn, type CombineRule, type MachineConfigV2 } from './configV2'
import { FLAG_BLESSED, FLAG_JUMPED, NEVER_LANDED, hashRoundResultV2, type BallRecord } from './hashV2'
import { CALM, afterLanding, type StormState } from './storm'
import { ballStream, type BallStream } from './stream'

export interface FrameV2 {
  readonly tick: number
  readonly balls: readonly BallPosition[]
  /** Angles (radians) of the gear, windmill rotors and golem arms, in layout order. */
  readonly gears: readonly number[]
  readonly windmills: readonly number[]
  readonly arms: readonly number[]
  readonly storm: boolean
}

export interface RoundOptionsV2 {
  /** Record a frame every N ticks (0 = none). 2 → 60 fps at 120 Hz. */
  readonly recordEvery?: number
}

export interface RoundResultV2 {
  /** One record per ball, in ball-id order. */
  readonly balls: readonly BallRecord[]
  /** Ball ids of landed balls in landing order (by tick, then ball id). */
  readonly landingOrder: readonly number[]
  readonly endTick: number
  readonly resultHash: string
  readonly frames: readonly FrameV2[]
  /** Why and where each lost ball was lost (diagnostics; not part of the hash). */
  readonly losses: readonly Loss[]
}

export interface Loss {
  readonly ballId: number
  /** timeout: in play too long · fell: below lostBelowY · roundEnd: still in play at maxTicks · unlaunched */
  readonly reason: 'timeout' | 'fell' | 'roundEnd' | 'unlaunched'
  /** Tick it was lost at (round end for `unlaunched`). */
  readonly tick: number
  readonly x: number
  readonly y: number
}

type World = InstanceType<typeof RAPIER.World>
type Body = ReturnType<World['createRigidBody']>

interface Marble {
  readonly id: number
  readonly body: Body
  readonly stream: BallStream
  readonly launchedAt: number
  bonus: number
  flags: number
  stillTicks: number
  inRune: boolean
  inJump: boolean
  inPortal: boolean
}

const COMBINE: Record<CombineRule, RAPIER.CoefficientCombineRule> = {
  average: RAPIER.CoefficientCombineRule.Average,
  min: RAPIER.CoefficientCombineRule.Min,
  multiply: RAPIER.CoefficientCombineRule.Multiply,
  max: RAPIER.CoefficientCombineRule.Max,
  sum: RAPIER.CoefficientCombineRule.Max,
}
const MAX_BONUS = 0xff

/** Restitution a collider gets, so that the configured combine rule comes out of Rapier's. */
function restitutionOf(surface: Surface, config: MachineConfigV2, isMarble: boolean): number {
  if (config.combine.restitution !== 'sum') return surface.restitution
  return isMarble ? 0 : Math.min(1, surface.restitution + config.layout.marble.surface.restitution)
}

function colliderFor(shape: Shape2D, surface: Surface, config: MachineConfigV2, isMarble = false) {
  const desc =
    shape.kind === 'circle'
      ? RAPIER.ColliderDesc.ball(shape.radius).setTranslation(shape.x, shape.y)
      : RAPIER.ColliderDesc.cuboid(shape.halfWidth, shape.halfHeight)
          .setTranslation(shape.x, shape.y)
          .setRotation(shape.angle)
  return desc
    .setRestitution(restitutionOf(surface, config, isMarble))
    .setFriction(surface.friction)
    .setRestitutionCombineRule(COMBINE[config.combine.restitution])
    .setFrictionCombineRule(COMBINE[config.combine.friction])
}

/** Does a circle overlap the shape? Boxes must be axis-aligned (validateConfigV2). */
export function circleOverlaps(x: number, y: number, r: number, s: Shape2D): boolean {
  if (s.kind === 'circle') {
    const dx = x - s.x
    const dy = y - s.y
    const reach = r + s.radius
    return dx * dx + dy * dy < reach * reach
  }
  const qx = Math.min(Math.max(x, s.x - s.halfWidth), s.x + s.halfWidth)
  const qy = Math.min(Math.max(y, s.y - s.halfHeight), s.y + s.halfHeight)
  const dx = x - qx
  const dy = y - qy
  return dx * dx + dy * dy < r * r
}

function wrapAngle(a: number): number {
  let d = a
  while (d > Math.PI) d -= 2 * Math.PI
  while (d < -Math.PI) d += 2 * Math.PI
  return d
}

interface Machine {
  readonly world: World
  readonly gears: readonly Body[]
  readonly windmills: readonly Body[]
  readonly arms: readonly { readonly body: Body; readonly rest: number }[]
}

function buildMachine(config: MachineConfigV2): Machine {
  const { layout } = config
  const world = new RAPIER.World({ x: layout.gravity.x, y: layout.gravity.y })
  world.timestep = 1 / config.timing.tickHz

  for (const part of layout.fixed) {
    for (const shape of part.shapes) world.createCollider(colliderFor(shape, part.surface, config))
  }
  const gears = layout.gears.map((g) => {
    const body = world.createRigidBody(
      RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(g.x, g.y).setRotation(g.angle),
    )
    for (const shape of g.shapes) world.createCollider(colliderFor(shape, g.surface, config), body)
    return body
  })
  // Pinned spinning parts: translation locked, no gravity, mass and inertia from Godot about the pin.
  const pinned = (p: (typeof layout.windmills)[number]) => {
    const body = world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(p.x, p.y)
        .setRotation(p.angle)
        .lockTranslations()
        .setGravityScale(0)
        .setCanSleep(false)
        .setAngularDamping(p.angularDamping)
        .setAdditionalMassProperties(p.mass ?? 1, { x: 0, y: 0 }, p.inertia ?? 1),
    )
    for (const shape of p.shapes) world.createCollider(colliderFor(shape, p.surface, config).setDensity(0), body)
    return body
  }
  const windmills = layout.windmills.map(pinned)
  const arms = layout.arms.map((a) => ({ body: pinned(a), rest: a.angle }))
  return { world, gears, windmills, arms }
}

function launchMarble(world: World, config: MachineConfigV2, at: Vec2, speed: number): Body {
  const { marble } = config.layout
  const body = world.createRigidBody(
    RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(at.x, at.y)
      .setLinvel(speed, 0)
      .setCcdEnabled(true)
      .setCanSleep(false)
      .setLinearDamping(marble.linearDamping)
      .setAngularDamping(marble.angularDamping),
  )
  world.createCollider(colliderFor({ kind: 'circle', x: 0, y: 0, radius: marble.radius }, marble.surface, config, true).setMass(marble.mass), body)
  return body
}

/** A marble that landed in a pocket this tick. */
export interface Landing {
  readonly ballId: number
  readonly record: BallRecord
}

/** A marble lost this tick (or at `end()`), with why and where. */
export interface LostBall extends Loss {
  readonly record: BallRecord
}

/** A bonus collected this tick: rune boost (+1), sky jump (+5), wizard's portal (+2). */
export interface BonusEvent {
  readonly ballId: number
  readonly kind: 'rune' | 'jump' | 'portal'
}

export interface StepEvents {
  /** The tick just simulated. */
  readonly tick: number
  readonly landed: readonly Landing[]
  readonly lost: readonly LostBall[]
  readonly bonuses: readonly BonusEvent[]
}

/**
 * The machine, one tick at a time. `runRoundV2` drives it for a seeded round; the arcade drives
 * it live (launch when the player asks). Call `free()` when done.
 */
export interface MachineV2 {
  /** Ticks simulated so far. */
  readonly tick: number
  /** Marbles in play. */
  readonly inPlay: number
  readonly storm: StormState
  /** Fewer than `maxInPlay` marbles in play. */
  canLaunch(): boolean
  /** Puts marble `ballId` on the launch point; it moves from the next `step()`. Draws its speed first. */
  launch(ballId: number, stream: BallStream): void
  /** Simulates one tick (module comment, steps 2–4). */
  step(): StepEvents
  snapshot(): FrameV2
  /** Every marble still in play is lost (`roundEnd`). */
  end(): readonly LostBall[]
  free(): void
}

export function createMachineV2(config: MachineConfigV2): MachineV2 {
  if (!physicsReady()) throw new Error('call `await initPhysics()` before using physics v2')
  const { layout, timing, rules } = config
  const s = layout.settings
  const dt = 1 / timing.tickHz
  const mass = layout.marble.mass
  const radius = layout.marble.radius
  const { sensors } = layout
  const stormRules = { hoardPocket: layout.hoardPocket, hitsForStorm: s.hoard_hits_for_storm, stormMarbles: s.storm_marbles }

  const machine = buildMachine(config)
  const { world } = machine
  let inPlay: Marble[] = []
  let storm: StormState = CALM
  let gearAngle = layout.gears.map((g) => g.angle)
  let tick = 0

  const record = (m: Marble, pocket: number, landedTick: number): BallRecord => {
    machine.world.removeRigidBody(m.body)
    return { pocket, bonus: Math.min(m.bonus, MAX_BONUS), flags: m.flags, landedTick }
  }
  const lose = (m: Marble, reason: Loss['reason']): LostBall => {
    const { x, y } = m.body.translation()
    return { ballId: m.id, reason, tick, x, y, record: record(m, -1, NEVER_LANDED) }
  }

  return {
    get tick() {
      return tick
    },
    get inPlay() {
      return inPlay.length
    },
    get storm() {
      return storm
    },
    canLaunch: () => inPlay.length < timing.maxInPlay,

    launch(ballId, stream) {
      if (inPlay.length >= timing.maxInPlay) throw new Error(`already ${timing.maxInPlay} marbles in play`)
      const speed = stream.between(s.launch_speed_min, Math.max(s.launch_speed_min, s.launch_speed_max))
      inPlay.push({
        id: ballId,
        body: launchMarble(world, config, layout.launchPoint, speed),
        stream,
        launchedAt: tick + 1,
        bonus: 0,
        flags: 0,
        stillTicks: 0,
        inRune: false,
        inJump: false,
        inPortal: false,
      })
    },

    step() {
      const now = tick + 1

      // 2. drive the machine
      const spin = s.gear_speed * (storm.storm ? rules.stormGearFactor : 1)
      gearAngle = gearAngle.map((a, i) => {
        const next = a - spin * dt
        machine.gears[i].setNextKinematicRotation(next)
        return next
      })
      machine.windmills.forEach((rotor, i) => {
        const dir = i % 2 === 0 ? 1 : -1
        const w = rotor.angvel()
        if (Math.abs(w) < s.windmill_spin) rotor.applyTorqueImpulse((dir * s.windmill_spin - w) * rules.windmillGain * dt, true)
      })
      for (const { body, rest } of machine.arms) {
        const d = wrapAngle(body.rotation() - rest)
        let torque = -rules.armStiffness * d - rules.armDamping * body.angvel()
        if (Math.abs(d) > rules.armKickAngle) torque -= Math.sign(d) * rules.armKick
        body.applyTorqueImpulse(torque * dt, true)
      }

      const breathing = scheduleOn(storm.storm ? rules.breathStorm : rules.breathCalm, now)
      const casting = scheduleOn(rules.updraft, now)
      const losing: [Marble, Loss['reason']][] = []
      for (const m of inPlay) {
        const p = m.body.translation()
        let fx = 0
        let fy = 0
        if (breathing && circleOverlaps(p.x, p.y, radius, sensors.breath)) {
          fx -= s.breath_force
          fy += m.stream.between(-rules.breathJitter, rules.breathJitter)
        }
        if (casting && circleOverlaps(p.x, p.y, radius, sensors.updraft)) {
          fx += m.stream.between(-rules.updraftJitter, rules.updraftJitter)
          fy += s.updraft_force
        }
        if (fx !== 0 || fy !== 0) m.body.applyImpulse({ x: fx * mass * dt, y: fy * mass * dt }, true)
        if (s.unstick_marbles) {
          const v = m.body.linvel()
          m.stillTicks = v.x * v.x + v.y * v.y < rules.unstickSpeed * rules.unstickSpeed ? m.stillTicks + 1 : 0
          if (m.stillTicks > rules.unstickTicks) {
            const jx = m.stream.between(-rules.unstickJitter, rules.unstickJitter)
            m.body.applyImpulse({ x: jx * mass, y: rules.unstickUp * mass }, true)
            m.stillTicks = 0
          }
        }
        if (p.y < rules.lostBelowY) losing.push([m, 'fell'])
        else if (now - m.launchedAt > timing.timeoutTicks) losing.push([m, 'timeout'])
      }
      const lost = losing.map(([m, reason]) => lose(m, reason))
      if (losing.length > 0) inPlay = inPlay.filter((m) => !losing.some(([l]) => l === m))

      // 3. step
      world.step()
      tick = now

      // 4. sensors, in ball-id order
      const landed: Landing[] = []
      const bonuses: BonusEvent[] = []
      const done: Marble[] = []
      for (const m of inPlay) {
        const p = m.body.translation()
        const inRune = circleOverlaps(p.x, p.y, radius, sensors.rune)
        if (inRune && !m.inRune && now % rules.runePeriod < rules.runeChargedBelow) {
          m.body.applyImpulse({ x: rules.runeImpulse.x * mass, y: rules.runeImpulse.y * mass }, true)
          m.bonus += rules.runeBonus
          bonuses.push({ ballId: m.id, kind: 'rune' })
        }
        m.inRune = inRune
        const inJump = circleOverlaps(p.x, p.y, radius, sensors.jump)
        if (inJump && !m.inJump && (m.flags & FLAG_JUMPED) === 0) {
          m.flags |= FLAG_JUMPED
          m.bonus += rules.jumpBonus
          bonuses.push({ ballId: m.id, kind: 'jump' })
        }
        m.inJump = inJump
        const inPortal = circleOverlaps(p.x, p.y, radius, sensors.portalIn)
        if (inPortal && !m.inPortal) {
          m.body.setTranslation(layout.portalExit, true)
          m.body.setLinvel(rules.portalVelocity, true)
          m.flags |= FLAG_BLESSED
          m.bonus += rules.portalBonus
          bonuses.push({ ballId: m.id, kind: 'portal' })
        }
        m.inPortal = inPortal
        const pocket = sensors.pockets.findIndex((box) => circleOverlaps(p.x, p.y, radius, box))
        if (pocket >= 0) {
          landed.push({ ballId: m.id, record: record(m, pocket, now) })
          storm = afterLanding(storm, pocket, stormRules)
          done.push(m)
        }
      }
      if (done.length > 0) inPlay = inPlay.filter((m) => !done.includes(m))
      return { tick, landed, lost, bonuses }
    },

    snapshot() {
      return {
        tick,
        balls: inPlay.map((m) => {
          const { x, y } = m.body.translation()
          return { id: m.id, x, y }
        }),
        gears: [...gearAngle],
        windmills: machine.windmills.map((b) => b.rotation()),
        arms: machine.arms.map((a) => a.body.rotation()),
        storm: storm.storm,
      }
    },

    end() {
      const lost = inPlay.map((m) => lose(m, 'roundEnd'))
      inPlay = []
      return lost
    },

    free() {
      world.free()
    },
  }
}

/**
 * A seeded round, one tick at a time: ball i launches at the first tick ≥ i · launchIntervalTicks
 * with room in play (SPEC §8.2). `runRoundV2` runs it to the end at once; the frontend steps it in
 * real time to show a round live. `result()` ends the round (marbles still in play are lost).
 */
export interface RoundRunnerV2 {
  readonly tick: number
  /** No more ticks to simulate (all balls finished, or maxTicks). */
  readonly done: boolean
  /** Balls launched so far. */
  readonly launched: number
  readonly storm: StormState
  /** Launch (if due) + one machine tick. */
  step(): StepEvents
  snapshot(): FrameV2
  /** Ends the round and returns its result (call once). */
  result(): RoundResultV2
  free(): void
}

export function createRoundRunnerV2(
  seed: Uint8Array,
  roundId: bigint,
  config: MachineConfigV2,
  options: RoundOptionsV2 = {},
): RoundRunnerV2 {
  const recordEvery = options.recordEvery ?? 0
  if (!physicsReady()) throw new Error('call `await initPhysics()` before runRoundV2')
  if (!Number.isInteger(recordEvery) || recordEvery < 0) {
    throw new RangeError(`recordEvery must be a non-negative integer (got ${recordEvery})`)
  }
  if (seed.length !== SEED_BYTES) throw new Error(`seed must be ${SEED_BYTES} bytes`)

  const { timing, layout } = config
  const count = timing.ballsPerRound
  const records: BallRecord[] = Array.from({ length: count }, () => ({
    pocket: -1,
    bonus: 0,
    flags: 0,
    landedTick: NEVER_LANDED,
  }))
  const landingOrder: number[] = []
  const frames: FrameV2[] = []
  const losses: Loss[] = []
  const keepLost = (lost: readonly LostBall[]) => {
    for (const { record, ...loss } of lost) {
      records[loss.ballId] = record
      losses.push(loss)
    }
  }

  const machine = createMachineV2(config)
  let nextBall = 0
  let finished: RoundResultV2 | null = null
  const done = () => !(machine.tick < timing.maxTicks && (nextBall < count || machine.inPlay > 0))

  return {
    get tick() {
      return machine.tick
    },
    get done() {
      return finished !== null || done()
    },
    get launched() {
      return nextBall
    },
    get storm() {
      return machine.storm
    },
    step() {
      if (finished || done()) throw new Error('the round is over')
      // 1. launch
      if (nextBall < count && machine.tick >= nextBall * timing.launchIntervalTicks && machine.canLaunch()) {
        machine.launch(nextBall, ballStream(seed, roundId, nextBall))
        nextBall++
      }
      const events = machine.step()
      keepLost(events.lost)
      for (const { ballId, record } of events.landed) {
        records[ballId] = record
        landingOrder.push(ballId)
      }
      if (recordEvery > 0 && machine.tick % recordEvery === 0) frames.push(machine.snapshot())
      return events
    },
    snapshot: () => machine.snapshot(),
    result() {
      if (finished) return finished
      // Round over: anything still in play is lost; unlaunched balls keep their lost record.
      keepLost(machine.end())
      for (let id = nextBall; id < count; id++) {
        losses.push({ ballId: id, reason: 'unlaunched', tick: machine.tick, x: layout.launchPoint.x, y: layout.launchPoint.y })
      }
      finished = {
        balls: records,
        landingOrder,
        endTick: machine.tick,
        resultHash: hashRoundResultV2({ version: config.version, seed, roundId, balls: records }),
        frames,
        losses,
      }
      return finished
    },
    free: () => machine.free(),
  }
}

export function runRoundV2(
  seed: Uint8Array,
  roundId: bigint,
  config: MachineConfigV2,
  options: RoundOptionsV2 = {},
): RoundResultV2 {
  const runner = createRoundRunnerV2(seed, roundId, config, options)
  try {
    while (!runner.done) runner.step()
    return runner.result()
  } finally {
    runner.free()
  }
}
