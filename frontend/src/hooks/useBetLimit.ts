/**
 * useBetLimit: the largest bet the house can cover (onchain/bet.ts `maxBetMist`), from the House treasury.
 * Read on mount, every 30 s, and when `refreshKey` changes (e.g. a round settled).
 * `loading` until the first read; a failed read keeps the last value.
 */
import { useEffect, useState } from 'react'
import type { ClientWithCoreApi } from '@mysten/sui/client'
import { fetchHouseTreasury, type Deployment } from '@pachinko/chain'
import { maxBetMist } from '../onchain/bet'

export const BET_LIMIT_POLL_MS = 30_000

export interface BetLimit {
  readonly loading: boolean
  /** Largest bet allowed, or null for no limit. */
  readonly max: bigint | null
}

export function useBetLimit(client: ClientWithCoreApi, deployment: Deployment, refreshKey: unknown): BetLimit {
  const [limit, setLimit] = useState<BetLimit>({ loading: true, max: null })
  useEffect(() => {
    let alive = true
    const read = async () => {
      try {
        const treasury = await fetchHouseTreasury(client, deployment)
        if (alive) setLimit({ loading: false, max: maxBetMist(treasury, deployment.house.multipliersBps) })
      } catch {
        // keep the last limit; the next poll tries again
      }
    }
    void read()
    const timer = setInterval(() => void read(), BET_LIMIT_POLL_MS)
    return () => {
      alive = false
      clearInterval(timer)
    }
  }, [client, deployment, refreshKey])
  return limit
}
