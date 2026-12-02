/**
 * runRound: simulates one full round on machine `pachinko-v0.2.0` (the Sakura shrine board) and returns
 * where every ball landed. Ported from sakura-pachinko/src/sim.ts (docs/plans/sakura-board-design.md).
 *
 * Tick loop (fixed order, so every platform does exactly the same thing):
 *   1. spawn the ball whose launch tick is now (ball-id order; x and vx from the seed, SPEC §2)
 *   2. spinners: set next rotation to ω · (tick + 1) · dt (a function of the tick, never accumulated)
 *   3. in ball-id order: push-zone impulses, then the anti-stuck nudge
 *   4. world.step()  (dt = 1 / tickHz)
 *   5. in ball-id order: a ball below `exitY` has landed → pocket chosen by x, ball removed
 * Ends when every ball has landed, or at maxTicks (remaining balls → -1).
 */
import RAPIER from '@dimforge/rapier2d-deterministic-compat'
import { spinnerAngle, type MachineConfig } from './config'
import { hashRoundResult } from './hash'
import { deriveRoundLaunches, type Launch } from './seed'

export const OUTCOME_NONE = -1

export interface BallPosition {
  readonly id: number
  readonly x: number
  readonly y: number
}

export interface Frame {
  readonly tick: number
  readonly balls: readonly BallPosition[]
}

export interface RoundOptions {
  /** Record ball positions every N ticks (0 = no frames). E.g. 2 → 60 fps at 120 Hz. */
  readonly recordEvery?: number
}

export interface RoundResult {
  /** Pocket id per ball in ball-id order; -1 = did not land before maxTicks. */
  readonly outcomes: readonly number[]
  /** Tick at which each ball landed; -1 if it never did. */
  readonly landedAtTick: readonly number[]
  /** Last simulated tick. */
  readonly endTick: number
  readonly resultHash: string
  readonly frames: readonly Frame[]
}

let initialised: Promise<void> | null = null

/** Loads Rapier's WASM. Call (and await) once before runRound; safe to call again. */
export function initPhysics(): Promise<void> {
  initialised ??= RAPIER.init()
  return initialised
}

type World = InstanceType<typeof RAPIER.World>
type Body = ReturnType<World['createRigidBody']>

/**
 * Builds the board. Order is fixed: one fixed body with the walls (polylines), pins and kickers in
 * config order; then each spinner's kinematic body with its hub and arms.
 */
function buildWorld(config: MachineConfig): { world: World; spinners: Body[] } {
  const world = new RAPIER.World({ x: config.gravity.x, y: config.gravity.y })
  world.timestep = 1 / config.timing.tickHz
  const { material, spinnerMaterial } = config

  const fixed = world.createRigidBody(RAPIER.RigidBodyDesc.fixed())
  for (const wall of config.walls) {
    const points = new Float32Array(wall.points.flatMap((p) => [p.x, p.y]))
    world.createCollider(
      RAPIER.ColliderDesc.polyline(points).setFriction(material.friction).setRestitution(material.restitution),
      fixed,
    )
  }
  for (const pin of config.pins) {
    world.createCollider(
      RAPIER.ColliderDesc.ball(pin.r)
        .setTranslation(pin.x, pin.y)
        .setFriction(material.friction)
        .setRestitution(material.restitution),
      fixed,
    )
  }
  for (const kicker of config.kickers) {
    world.createCollider(
      RAPIER.ColliderDesc.ball(kicker.r)
        .setTranslation(kicker.x, kicker.y)
        .setFriction(material.friction)
        .setRestitution(kicker.restitution)
        .setRestitutionCombineRule(RAPIER.CoefficientCombineRule.Max),
      fixed,
    )
  }

  const spinners = config.spinners.map((s) => {
    const body = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(s.x, s.y))
    world.createCollider(
      RAPIER.ColliderDesc.ball(s.hubRadius)
        .setRestitution(spinnerMaterial.restitution)
        .setFriction(spinnerMaterial.friction),
      body,
    )
    for (const arm of s.arms) {
      world.createCollider(
        RAPIER.ColliderDesc.cuboid(arm.halfLength, arm.halfWidth)
          .setTranslation(arm.x, arm.y)
          .setRotation(arm.angle)
          .setRestitution(spinnerMaterial.restitution)
          .setFriction(spinnerMaterial.friction),
        body,
      )
    }
    return body
  })
  return { world, spinners }
}

function spawnBall(world: World, launch: Launch, config: MachineConfig): Body {
  const { ball } = config
  const body = world.createRigidBody(
    RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(launch.x, launch.y)
      .setLinvel(launch.vx, launch.vy)
      .setCcdEnabled(true),
  )
  world.createCollider(
    RAPIER.ColliderDesc.ball(ball.radius)
      .setRestitution(ball.restitution)
      .setFriction(ball.friction)
      .setDensity(ball.density),
    body,
  )
  return body
}

function pocketAt(x: number, config: MachineConfig): number {
  const pocket = config.pockets.find((p) => x >= p.xMin && x < p.xMax)
  // Outside 0..width (can't happen inside the dome) or exactly on the right edge: the nearest end pocket.
  if (pocket) return pocket.id
  return x < 0 ? config.pockets[0].id : config.pockets[config.pockets.length - 1].id
}

function assertRunnable(seed: Uint8Array, config: MachineConfig, recordEvery: number) {
  if (initialised === null) throw new Error('call `await initPhysics()` before runRound')
  if (!Number.isInteger(recordEvery) || recordEvery < 0) {
    throw new RangeError(`recordEvery must be a non-negative integer (got ${recordEvery})`)
  }
  if (seed.length !== 32) throw new Error('seed must be 32 bytes')
  if (config.timing.ballsPerRound < 1) throw new RangeError('ballsPerRound must be >= 1')
}

export function runRound(
  seed: Uint8Array,
  roundId: bigint,
  config: MachineConfig,
  options: RoundOptions = {},
): RoundResult {
  const recordEvery = options.recordEvery ?? 0
  assertRunnable(seed, config, recordEvery)

  const launches = deriveRoundLaunches(seed, roundId, config)
  const count = launches.length
  const { tickHz, maxTicks } = config.timing
  const dt = 1 / tickHz
  const { nudge } = config
  const slowSpeedSq = nudge.speedBelow * nudge.speedBelow
  const outcomes: number[] = new Array(count).fill(OUTCOME_NONE)
  const landedAtTick: number[] = new Array(count).fill(OUTCOME_NONE)
  const bodies: (Body | null)[] = new Array(count).fill(null)
  const slowTicks: number[] = new Array(count).fill(0)
  const frames: Frame[] = []

  const { world, spinners } = buildWorld(config)
  let nextLaunch = 0
  let landed = 0
  let tick = 0
  try {
    while (landed < count && tick < maxTicks) {
      // 1. spawn
      while (nextLaunch < count && launches[nextLaunch].tick === tick) {
        bodies[nextLaunch] = spawnBall(world, launches[nextLaunch], config)
        nextLaunch++
      }
      // 2. spinners: the pose after this step
      config.spinners.forEach((s, i) => spinners[i].setNextKinematicRotation(spinnerAngle(s, tick + 1, tickHz)))
      // 3. push zones, then the anti-stuck nudge, in ball-id order
      for (let id = 0; id < count; id++) {
        const body = bodies[id]
        if (body === null) continue
        const pos = body.translation()
        const mass = body.mass()
        for (const z of config.zones) {
          if (pos.x >= z.x && pos.x <= z.x + z.width && pos.y >= z.y && pos.y <= z.y + z.height) {
            body.applyImpulse({ x: z.force.x * dt * mass, y: z.force.y * dt * mass }, true)
          }
        }
        const v = body.linvel()
        slowTicks[id] = v.x * v.x + v.y * v.y < slowSpeedSq ? slowTicks[id] + 1 : 0
        if (slowTicks[id] === nudge.afterTicks) {
          const dir = (tick + id) % 2 === 0 ? 1 : -1
          body.applyImpulse({ x: nudge.impulse.x * dir * mass, y: nudge.impulse.y * mass }, true)
        }
      }
      // 4. physics
      world.step()
      tick++
      // 5. landings, in ball-id order
      for (let id = 0; id < count; id++) {
        const body = bodies[id]
        if (body === null) continue
        const pos = body.translation()
        if (pos.y > config.exitY) {
          outcomes[id] = pocketAt(pos.x, config)
          landedAtTick[id] = tick
          world.removeRigidBody(body)
          bodies[id] = null
          landed++
        }
      }

      if (recordEvery > 0 && tick % recordEvery === 0) {
        const balls: BallPosition[] = []
        bodies.forEach((body, id) => {
          if (body !== null) {
            const { x, y } = body.translation()
            balls.push({ id, x, y })
          }
        })
        frames.push({ tick, balls })
      }
    }
  } finally {
    world.free()
  }

  return {
    outcomes,
    landedAtTick,
    endTick: tick,
    resultHash: hashRoundResult({ version: config.version, seed, roundId, outcomes }),
    frames,
  }
}
