import { describe, expect, it } from 'vitest'
import { DEFAULT_CONFIG, GOLDEN_ROUNDS, LANTERN_FALLS_CONFIG } from '@pachinko/physics'
import { createChecker, inlineChecker } from './checker'

const V1 = GOLDEN_ROUNDS.find((g) => g.version === DEFAULT_CONFIG.version)!

describe('inlineChecker (same physics as the worker, on this thread)', () => {
  it('replays a round with the engine of its version', async () => {
    const replay = await inlineChecker.replay(V1.seedHex, V1.roundId, V1.version)
    expect([replay.engine, replay.resultHash, replay.endTick]).toEqual(['v1', V1.resultHash, V1.endTick])
  })

  it('rejects a version this build cannot replay', async () => {
    await expect(inlineChecker.replay(V1.seedHex, 1n, 'pachinko-v9')).rejects.toThrow(/pachinko-v9/)
  })

  it('self-tests every golden round', async () => {
    const results = await inlineChecker.selfTest()
    expect(results.map((r) => [r.version, r.ok])).toEqual([
      [DEFAULT_CONFIG.version, true],
      [LANTERN_FALLS_CONFIG.version, true],
    ])
  }, 60_000)
})

interface FakeWorker {
  onmessage: ((e: MessageEvent) => void) | null
  onerror: ((e: ErrorEvent) => void) | null
  posted: unknown[]
  terminated: boolean
}

/** Worker stand-ins that record what they are sent. */
function fakeWorkers() {
  const workers: FakeWorker[] = []
  const make = () => {
    const w = {
      onmessage: null,
      onerror: null,
      posted: [] as unknown[],
      terminated: false,
      postMessage(m: unknown) {
        w.posted.push(m)
      },
      terminate() {
        w.terminated = true
      },
    }
    workers.push(w)
    return w as unknown as Worker
  }
  return { workers, make }
}

describe('createChecker', () => {
  it('runs on this thread when the browser has no Web Workers', async () => {
    const checker = createChecker(undefined)
    expect((await checker.replay(V1.seedHex, V1.roundId, V1.version)).resultHash).toBe(V1.resultHash)
  })

  it('passes requests to one worker and matches each reply to its request', async () => {
    const { workers, make } = fakeWorkers()
    const checker = createChecker(make)
    const first = checker.replay(V1.seedHex, 7n, V1.version)
    const second = checker.replay(V1.seedHex, 8n, V1.version)
    expect(workers).toHaveLength(1)
    expect(workers[0].posted).toEqual([
      { id: 1, kind: 'replay', seedHex: V1.seedHex, roundId: 7n, version: V1.version },
      { id: 2, kind: 'replay', seedHex: V1.seedHex, roundId: 8n, version: V1.version },
    ])
    workers[0].onmessage!({ data: { id: 2, ok: false, error: 'boom' } } as MessageEvent)
    workers[0].onmessage!({ data: { id: 1, ok: true, value: { resultHash: 'aa' } } } as MessageEvent)
    await expect(second).rejects.toThrow('boom')
    await expect(first).resolves.toEqual({ resultHash: 'aa' })
  })

  it('fails every pending request if the worker crashes, and starts a fresh one next time', async () => {
    const { workers, make } = fakeWorkers()
    const checker = createChecker(make)
    const pending = checker.replay(V1.seedHex, 1n, V1.version)
    workers[0].onerror!({ message: 'wasm failed' } as ErrorEvent)
    await expect(pending).rejects.toThrow(/wasm failed/)
    expect(workers[0].terminated).toBe(true)
    void checker.selfTest().catch(() => {})
    expect(workers).toHaveLength(2)
    expect(workers[1].posted).toEqual([{ id: 2, kind: 'selfTest' }])
  })
})
