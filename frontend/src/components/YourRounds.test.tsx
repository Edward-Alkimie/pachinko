// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { RoundActivity } from '../onchain/activity'
import { YourRounds } from './YourRounds'

afterEach(cleanup)

const ME = `0x${'0a'.repeat(32)}`
const OTHER = `0x${'0b'.repeat(32)}`

function round(roundId: bigint, player: string, netMist: bigint | null, startedMs: number): RoundActivity {
  return {
    roundId,
    round: `0x${roundId.toString(16).padStart(64, '0')}`,
    player,
    betMist: 10_000_000n,
    startedMs,
    status: netMist === null ? 'seeded' : 'paid',
    returnedMist: null,
    challenger: null,
    challengeBondMist: 0n,
    resolution: null,
    committee: [],
    slashes: [],
    rewards: [],
    playerNet: netMist === null ? null : { lines: [], netMist },
    steps: [],
  }
}

describe('YourRounds', () => {
  it('asks for a wallet first', () => {
    render(<YourRounds account={null} rounds={[]} error={null} current={null} onSelect={vi.fn()} />)
    expect(screen.getByText(/Connect a wallet on the Play view/)).toBeTruthy()
  })

  it("lists only the wallet's rounds, newest first, with their net, and opens one on click", () => {
    const onSelect = vi.fn()
    render(
      <YourRounds
        account={ME}
        rounds={[round(3n, ME, 5_000_000n, 3_000), round(4n, OTHER, 0n, 4_000), round(6n, ME, -10_000_000n, 6_000), round(7n, ME, null, 7_000)]}
        error={null}
        current={6n}
        onSelect={onSelect}
      />,
    )
    const items = within(screen.getByRole('list', { name: 'Your rounds' })).getAllByRole('button')
    expect(items.map((b) => b.querySelector('.hist-id')?.textContent)).toEqual(['#7', '#6', '#3'])
    expect(items[1].getAttribute('aria-current')).toBe('true')
    expect(items[1].textContent).toContain('−0.01')
    expect(items[2].textContent).toContain('+0.005')
    expect(items[0].textContent).toContain('…')
    fireEvent.click(items[2])
    expect(onSelect).toHaveBeenCalledWith(3n)
  })

  it('says when there are no rounds yet, or the chain cannot be read', () => {
    const { rerender } = render(
      <YourRounds account={ME} rounds={[round(4n, OTHER, 0n, 1)]} error={null} current={null} onSelect={vi.fn()} />,
    )
    expect(screen.getByText(/No rounds from this wallet yet/)).toBeTruthy()
    rerender(<YourRounds account={ME} rounds={[]} error="network down" current={null} onSelect={vi.fn()} />)
    expect(screen.getByText(/network down/)).toBeTruthy()
  })
})
