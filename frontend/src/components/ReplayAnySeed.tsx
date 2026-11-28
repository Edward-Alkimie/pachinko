/**
 * "Replay any seed": the seed form (SeedInput) plus its result at once. Each replay is handed to
 * `onWatch` (the board for v1, Lantern Falls for v2) and checked by the page's checker in a Web
 * Worker, so the hash and score show in seconds while the balls are still falling.
 */
import { useRef, useState } from 'react'
import type { Replay } from '@pachinko/physics'
import { defaultChecker, type Checker } from '../replay/checker'
import { CopyValue } from './CopyValue'
import { SeedInput } from './SeedInput'

interface Props {
  readonly onWatch: (seedHex: string, roundId: bigint, version: string) => void
  readonly disabled?: boolean
  readonly checker?: Checker
}

type Result = { readonly status: 'checking' } | { readonly status: 'done'; readonly replay: Replay } | { readonly status: 'error'; readonly error: string }

export function ReplayAnySeed({ onWatch, disabled = false, checker = defaultChecker }: Props) {
  const [result, setResult] = useState<Result | null>(null)
  // A newer replay makes an older, slower check drop its result.
  const run = useRef(0)

  const replay = (seedHex: string, roundId: bigint, version: string) => {
    onWatch(seedHex, roundId, version)
    const mine = ++run.current
    setResult({ status: 'checking' })
    checker.replay(seedHex, roundId, version).then(
      (r) => mine === run.current && setResult({ status: 'done', replay: r }),
      (e: unknown) => mine === run.current && setResult({ status: 'error', error: e instanceof Error ? e.message : String(e) }),
    )
  }

  return (
    <>
      <SeedInput onReplay={replay} disabled={disabled} />
      {result?.status === 'checking' && <p className="hint">Checking the seed in your browser…</p>}
      {result?.status === 'error' && <p className="error">The check failed: {result.error}</p>}
      {result?.status === 'done' && <Summary replay={result.replay} />}
    </>
  )
}

function Summary({ replay }: { replay: Replay }) {
  const landed = replay.balls.filter((b) => b.pocket >= 0).length
  const s = replay.score
  return (
    <div className="seed-result">
      <p className="hint">
        {`landed ${landed} / ${replay.balls.length}`}
        {s && ` · ${s.winMultiple.toFixed(2)} × bet · storms ${s.storms} · patterns ${s.patterns}`}
      </p>
      <CopyValue label="result hash" value={replay.resultHash} as="div" />
    </div>
  )
}
