import { useState, type FormEvent } from 'react'
import { DEFAULT_CONFIG, LANTERN_FALLS_CONFIG } from '@pachinko/physics'
import { checkRoundId, checkSeed, normalizeSeed } from '../lib/validation'

interface Props {
  /** Called with a valid, normalised seed, round id and the physics version to replay with. */
  onReplay: (seedHex: string, roundId: bigint, version: string) => void
  disabled?: boolean
}

/** The physics a seed can be replayed with (every version this build has). */
const PHYSICS = [
  { version: LANTERN_FALLS_CONFIG.version, name: 'Lantern Falls' },
  { version: DEFAULT_CONFIG.version, name: 'Classic board (on-chain rounds)' },
] as const

/**
 * Form to replay a specific seed + round id with a chosen physics version. Replaying the same
 * triple must always give the same balls, pockets and hash — that's the whole point.
 */
export function SeedInput({ onReplay, disabled = false }: Props) {
  const [seed, setSeed] = useState('')
  const [roundId, setRoundId] = useState('1')
  const [version, setVersion] = useState<string>(PHYSICS[0].version)
  const [error, setError] = useState<string | null>(null)

  const submit = (e: FormEvent) => {
    e.preventDefault()
    // Validate both fields; show the first problem found.
    const problem = checkSeed(seed) ?? checkRoundId(roundId)
    setError(problem)
    if (problem === null) onReplay(normalizeSeed(seed), BigInt(roundId.trim()), version)
  }

  return (
    <form className="seed-input" onSubmit={submit} aria-label="Replay a seed">
      <label>
        Seed
        <input
          value={seed}
          onChange={(e) => setSeed(e.target.value)}
          placeholder="64 hex characters"
          spellCheck={false}
          autoComplete="off"
        />
      </label>
      <label className="round-id">
        Round
        <input value={roundId} onChange={(e) => setRoundId(e.target.value)} inputMode="numeric" />
      </label>
      <label>
        Physics
        <select value={version} onChange={(e) => setVersion(e.target.value)}>
          {PHYSICS.map((p) => (
            <option key={p.version} value={p.version}>
              {p.name} · {p.version}
            </option>
          ))}
        </select>
      </label>
      <button type="submit" disabled={disabled}>
        Replay seed
      </button>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </form>
  )
}
