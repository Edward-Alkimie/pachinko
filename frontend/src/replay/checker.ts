/**
 * The page's physics check, off the main thread: a v2 round takes ~3 s to compute, which would
 * freeze the page. `defaultChecker` sends each request to one module Web Worker
 * (replay.worker.ts) and matches replies by id; without Worker support (tests, very old
 * browsers) it runs the same code on this thread.
 *
 *   replay(seedHex, roundId, version) → Replay   (replayRound with that version's engine)
 *   selfTest()                        → SelfTestResult[] (the golden rounds: does this browser agree?)
 *
 * A crashed worker fails its pending requests and is replaced on the next request.
 */
import {
  initPhysics,
  parseSeed,
  replayRound,
  selfTest,
  type Replay,
  type SelfTestResult,
} from '@pachinko/physics'

export interface Checker {
  replay(seedHex: string, roundId: bigint, version: string): Promise<Replay>
  selfTest(): Promise<SelfTestResult[]>
}

export type CheckRequest =
  | { readonly id: number; readonly kind: 'replay'; readonly seedHex: string; readonly roundId: bigint; readonly version: string }
  | { readonly id: number; readonly kind: 'selfTest' }

export type CheckReply =
  | { readonly id: number; readonly ok: true; readonly value: Replay | SelfTestResult[] }
  | { readonly id: number; readonly ok: false; readonly error: string }

/** Runs on whatever thread calls it (the worker uses it too). */
export const inlineChecker: Checker = {
  async replay(seedHex, roundId, version) {
    await initPhysics()
    return replayRound(parseSeed(seedHex), roundId, version)
  },
  async selfTest() {
    await initPhysics()
    return selfTest()
  },
}

/** Answers one request (the worker's message handler). Never throws: errors become a reply. */
export async function handleRequest(request: CheckRequest): Promise<CheckReply> {
  try {
    const value =
      request.kind === 'replay'
        ? await inlineChecker.replay(request.seedHex, request.roundId, request.version)
        : await inlineChecker.selfTest()
    return { id: request.id, ok: true, value }
  } catch (e) {
    return { id: request.id, ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

interface Pending {
  resolve(value: unknown): void
  reject(error: Error): void
}

/** A checker backed by workers from `makeWorker`, or the inline one when that is undefined. */
export function createChecker(makeWorker: (() => Worker) | undefined): Checker {
  if (!makeWorker) return inlineChecker
  let worker: Worker | null = null
  let nextId = 0
  const pending = new Map<number, Pending>()

  const failAll = (message: string) => {
    for (const p of pending.values()) p.reject(new Error(message))
    pending.clear()
  }
  const getWorker = () => {
    if (worker) return worker
    const w = makeWorker()
    w.onmessage = (e: MessageEvent<CheckReply>) => {
      const reply = e.data
      const p = pending.get(reply.id)
      if (!p) return
      pending.delete(reply.id)
      if (reply.ok) p.resolve(reply.value)
      else p.reject(new Error(reply.error))
    }
    w.onerror = (e: ErrorEvent) => {
      w.terminate()
      if (worker === w) worker = null
      failAll(`the physics check stopped: ${e.message || 'worker error'}`)
    }
    worker = w
    return w
  }
  const send = <T,>(request: CheckRequest) =>
    new Promise<T>((resolve, reject) => {
      pending.set(request.id, { resolve: resolve as (v: unknown) => void, reject })
      getWorker().postMessage(request)
    })

  return {
    replay: (seedHex, roundId, version) => send<Replay>({ id: ++nextId, kind: 'replay', seedHex, roundId, version }),
    selfTest: () => send<SelfTestResult[]>({ id: ++nextId, kind: 'selfTest' }),
  }
}

/** The page's checker: one module worker, or inline where Workers don't exist. */
export const defaultChecker: Checker = createChecker(
  typeof Worker === 'undefined'
    ? undefined
    : () => new Worker(new URL('./replay.worker.ts', import.meta.url), { type: 'module' }),
)
