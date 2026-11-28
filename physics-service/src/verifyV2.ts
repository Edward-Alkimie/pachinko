/**
 * POST /verify for Lantern Falls (physics v2) rounds, as pure functions (app.ts routes a request
 * here when its configVersion is LANTERN_FALLS_CONFIG.version; v1 requests stay in verify.ts).
 *
 *   { seed, roundId, configVersion: "pachinko-v0.2.0", balls: [{ pocket, bonus, flags, landedTick } × 100] }
 *     → runRoundV2(seed, roundId) on the server → every field of every ball compared
 *     → { ok, configVersion, seed, roundId, resultHash, serverBalls, mismatches: [{ ballId, client, server }] }
 *
 * The server's records are authoritative (docs/SPEC.md §4). Contract: docs/SPEC.md §6.
 */
import {
  FLAG_BLESSED,
  FLAG_JUMPED,
  LANTERN_FALLS_CONFIG,
  NEVER_LANDED,
  parseSeed,
  runRoundV2,
  type BallRecord,
} from '@pachinko/physics'
import { fail, ok, parseRoundId, parseSeedHex, type Parsed } from './parse'

const CONFIG = LANTERN_FALLS_CONFIG
const POCKETS = CONFIG.layout.sensors.pockets.length
const BALLS = CONFIG.timing.ballsPerRound

export interface VerifyV2Request {
  readonly seedHex: string
  readonly roundId: bigint
  /** The client's record per ball, ball-id order. */
  readonly balls: readonly BallRecord[]
}

export interface BallMismatch {
  readonly ballId: number
  readonly client: BallRecord
  readonly server: BallRecord
}

export interface VerifyV2Result {
  readonly ok: boolean
  readonly configVersion: string
  readonly seed: string
  /** Decimal string: u64 does not fit a JSON number. */
  readonly roundId: string
  /** RESULT-V2 hash of the *server's* records. */
  readonly resultHash: string
  readonly serverBalls: readonly BallRecord[]
  readonly mismatches: readonly BallMismatch[]
}

const isInt = (v: unknown, min: number, max: number): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max

/** One ball record, every field in range and lost ⇔ never landed. */
function parseBall(input: unknown, i: number): Parsed<BallRecord> {
  const at = `balls[${i}]`
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    return fail(`${at} must be an object { pocket, bonus, flags, landedTick }`)
  }
  const { pocket, bonus, flags, landedTick } = input as Record<string, unknown>
  if (!isInt(pocket, -1, POCKETS - 1)) return fail(`${at}.pocket must be an integer from -1 to ${POCKETS - 1}`)
  if (!isInt(bonus, 0, 255)) return fail(`${at}.bonus must be an integer from 0 to 255`)
  if (!isInt(flags, 0, FLAG_BLESSED | FLAG_JUMPED)) return fail(`${at}.flags must be an integer from 0 to 3`)
  if (!isInt(landedTick, 0, NEVER_LANDED)) return fail(`${at}.landedTick must be an integer from 0 to ${NEVER_LANDED}`)
  if ((pocket === -1) !== (landedTick === NEVER_LANDED)) {
    return fail(`${at}: a lost ball (pocket -1) has landedTick ${NEVER_LANDED}, and only a lost ball`)
  }
  return ok({ pocket, bonus, flags, landedTick })
}

/** Checks the shape of an untrusted v2 request body (configVersion is checked by app.ts). */
export function parseVerifyV2Request(body: unknown): Parsed<VerifyV2Request> {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return fail('body must be a JSON object')
  const fields = body as Record<string, unknown>
  const seed = parseSeedHex(fields.seed)
  if (!seed.ok) return fail(seed.error)
  const roundId = parseRoundId(fields.roundId)
  if (!roundId.ok) return fail(roundId.error)
  if (!Array.isArray(fields.balls)) return fail(`balls must be an array of ${BALLS} ball records`)
  if (fields.balls.length !== BALLS) return fail(`balls must have exactly ${BALLS} entries (got ${fields.balls.length})`)
  const balls: BallRecord[] = []
  for (const [i, b] of fields.balls.entries()) {
    const parsed = parseBall(b, i)
    if (!parsed.ok) return fail(parsed.error)
    balls.push(parsed.value)
  }
  return ok({ seedHex: seed.value, roundId: roundId.value, balls })
}

const sameBall = (a: BallRecord, b: BallRecord) =>
  a.pocket === b.pocket && a.bonus === b.bonus && a.flags === b.flags && a.landedTick === b.landedTick

/** Re-runs the round on the server and compares every ball. Requires `await initPhysics()`; ~3 s of CPU. */
export function verifyRoundV2(request: VerifyV2Request): VerifyV2Result {
  const server = runRoundV2(parseSeed(request.seedHex), request.roundId, CONFIG)
  const mismatches = server.balls.flatMap((s, ballId) =>
    sameBall(request.balls[ballId], s) ? [] : [{ ballId, client: request.balls[ballId], server: s }],
  )
  return {
    ok: mismatches.length === 0,
    configVersion: CONFIG.version,
    seed: request.seedHex,
    roundId: request.roundId.toString(),
    resultHash: server.resultHash,
    serverBalls: server.balls,
    mismatches,
  }
}
