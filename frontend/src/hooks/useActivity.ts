/**
 * useActivity: the deployment's on-chain activity, kept up to date while the Activity view is open.
 *
 *   mount       → fetchActivity(all) → txs, cursor (one per entry function)
 *   every 10 s  → fetchActivity(after cursor) → mergeActivity: only the new transactions, oldest first
 *   refresh()   → the same, now
 *
 * A failed read keeps what was already shown and reports the error; the next poll tries again.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ClientWithCoreApi } from '@mysten/sui/client'
import { fetchActivity, mergeActivity, type ActivityCursor, type ActivityTx } from '@pachinko/chain'
import { roundsFrom } from '../onchain/activity'

export const ACTIVITY_POLL_MS = 10_000

export interface ActivityState {
  /** Nothing read yet. */
  readonly loading: boolean
  readonly txs: readonly ActivityTx[]
  /** The last read failed (what was read before stays shown). */
  readonly error: string | null
  /** When the last read succeeded. */
  readonly updatedMs: number | null
}

export function useActivity(client: ClientWithCoreApi, packageId: string) {
  const [state, setState] = useState<ActivityState>({ loading: true, txs: [], error: null, updatedMs: null })
  const cursor = useRef<ActivityCursor>({})
  // One read at a time, so a refresh during a poll never appends the same transactions twice.
  const reading = useRef(false)
  const alive = useRef(true)

  const refresh = useCallback(async () => {
    if (reading.current) return
    reading.current = true
    try {
      const page = await fetchActivity(client, packageId, cursor.current)
      if (!alive.current) return
      cursor.current = page.cursor
      setState((s) => ({ loading: false, txs: mergeActivity(s.txs, page.txs), error: null, updatedMs: Date.now() }))
    } catch (err) {
      if (!alive.current) return
      setState((s) => ({ ...s, loading: false, error: err instanceof Error ? err.message : String(err) }))
    } finally {
      reading.current = false
    }
  }, [client, packageId])

  useEffect(() => {
    alive.current = true
    void refresh()
    const timer = setInterval(() => void refresh(), ACTIVITY_POLL_MS)
    return () => {
      alive.current = false
      clearInterval(timer)
    }
  }, [refresh])

  const rounds = useMemo(() => roundsFrom(state.txs), [state.txs])
  return { state, rounds, refresh }
}
