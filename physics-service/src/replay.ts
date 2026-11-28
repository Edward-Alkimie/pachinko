/**
 * Replay CLI logic (cli.ts wires it to the terminal):
 *
 *   npm run replay -- <seed> [roundId] [--physics <version | v1 | v2>]
 *
 * Re-runs one round from its seed with the engine of its physics version (`replayRound`) and
 * prints a report: end tick, hash, pocket tally, every ball's outcome, and for Lantern Falls (v2)
 * the score. Same physics as the browser, so the hash must match what the page showed.
 * Without --physics it replays the on-chain version (`DEFAULT_CONFIG`, v1 until step 4b).
 */
import {
  DEFAULT_CONFIG,
  LANTERN_FALLS_CONFIG,
  engineFor,
  parseSeed,
  replayRound,
} from '@pachinko/physics'
import { fail, ok, parseRoundId, parseSeedHex, type Parsed } from './parse'

export const USAGE = 'Usage: npm run replay -- <seed: 64 hex chars> [roundId, default 1] [--physics <version | v1 | v2>]'

/** Short names for the --physics flag. */
const ALIASES: Readonly<Record<string, string>> = {
  v1: DEFAULT_CONFIG.version,
  v2: LANTERN_FALLS_CONFIG.version,
}

export interface ReplayArgs {
  readonly seedHex: string
  readonly roundId: bigint
  /** Physics version to replay with. */
  readonly version: string
}

/** Parses the CLI arguments (without `node` and the script path). */
export function parseReplayArgs(argv: readonly string[]): Parsed<ReplayArgs> {
  const positional: string[] = []
  let version: string = DEFAULT_CONFIG.version
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] !== '--physics') {
      positional.push(argv[i])
      continue
    }
    const value = argv[++i]
    if (value === undefined) return fail(`--physics needs a version\n${USAGE}`)
    version = Object.hasOwn(ALIASES, value) ? ALIASES[value] : value
    if (engineFor(version) === null) {
      return fail(`physics ${value} is not one this build can replay (known: ${Object.values(ALIASES).join(', ')})\n${USAGE}`)
    }
  }
  if (positional.length < 1 || positional.length > 2) return fail(USAGE)
  const seed = parseSeedHex(positional[0])
  if (!seed.ok) return fail(`${seed.error}\n${USAGE}`)
  const roundId = parseRoundId(positional[1] ?? '1')
  if (!roundId.ok) return fail(`${roundId.error}\n${USAGE}`)
  return ok({ seedHex: seed.value, roundId: roundId.value, version })
}

/** Width of the longest tally bar in the report. */
const BAR_WIDTH = 40

/**
 * Runs the round with `version`'s engine and returns the printable report.
 * Requires `await initPhysics()` first.
 */
export function replayReport(seedHex: string, roundId: bigint, version: string): string {
  const replay = replayRound(parseSeed(seedHex), roundId, version)
  const pockets =
    replay.engine === 'v2'
      ? LANTERN_FALLS_CONFIG.layout.pocketNames.map((name, id) => `pocket ${id} ${name}`)
      : DEFAULT_CONFIG.pockets.map((_, id) => `pocket ${id}`)
  const outcomes = replay.balls.map((b) => b.pocket)
  const landed = outcomes.filter((o) => o >= 0).length

  // Count balls per pocket, then draw a bar scaled to the fullest pocket.
  const tally = pockets.map((_, id) => outcomes.filter((o) => o === id).length)
  const most = Math.max(1, ...tally)
  const width = Math.max(...pockets.map((p) => p.length))
  const bars = tally.map((count, id) => {
    const bar = '#'.repeat(Math.round((count / most) * BAR_WIDTH))
    return `${pockets[id].padEnd(width)}  ${String(count).padStart(3)}  ${bar}`
  })

  const score = replay.score
  return [
    `config     ${replay.version}`,
    `seed       ${seedHex}`,
    `roundId    ${roundId}`,
    `endTick    ${replay.endTick}`,
    score
      ? `landed     ${landed} / ${outcomes.length} (lost ${outcomes.length - landed})`
      : `landed     ${landed} / ${outcomes.length}`,
    `resultHash ${replay.resultHash}`,
    ...(score
      ? [
          '',
          `win        ${score.winMultiple.toFixed(2)} × bet (on-chain rules, provisional jackpot)`,
          `storms     ${score.storms}`,
          `patterns   ${score.patterns}`,
          `jackpots   ${score.jackpots}`,
        ]
      : []),
    '',
    ...bars,
    '',
    `outcomes   ${outcomes.join(' ')}`,
  ].join('\n')
}
