// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Ranking, RankRow } from '../game/ranking'
import { Banzuke } from './Banzuke'

afterEach(cleanup)

const row = (rank: number, name: string, netMist: bigint, rounds: number, extra: Partial<RankRow> = {}): RankRow => ({
  rank,
  title: ['横綱', '大関', '大関'][rank - 1] ?? '前頭',
  address: `0x${rank.toString(16).padStart(64, '0')}`,
  name,
  linked: !name.startsWith('0x'),
  rounds,
  wageredMist: BigInt(rounds) * 10_000_000n,
  netMist,
  isYou: false,
  ...extra,
})

const RANKING: Ranking = {
  top: [row(1, 'kiana', 20_000_000n, 1), row(2, '0x0000…000c', 0n, 2), row(3, 'tanuki', -5_000_000n, 3)],
  you: row(12, 'kevin', -30_000_000n, 9, { isYou: true, title: '前頭' }),
  total: 14,
}

describe('Banzuke', () => {
  it('invites sign-in when signed out', () => {
    render(<Banzuke signedIn={false} ranking={RANKING} by="net" onBy={vi.fn()} error={null} />)
    expect(screen.getByText(/Sign in to see the 番付/)).toBeTruthy()
    expect(screen.queryByRole('list', { name: 'Ranking' })).toBeNull()
  })

  it('lists the top with titles, names and net SUI, and pins your own row', () => {
    render(<Banzuke signedIn ranking={RANKING} by="net" onBy={vi.fn()} error={null} />)
    const top = within(screen.getByRole('list', { name: 'Ranking' })).getAllByRole('listitem')
    expect(top).toHaveLength(3)
    expect(top[0].textContent).toContain('横綱')
    expect(top[0].textContent).toContain('kiana')
    expect(top[0].textContent).toContain('+0.02')
    expect(top[2].textContent).toContain('−0.005')
    const you = within(screen.getByRole('list', { name: 'Your place' })).getByRole('listitem')
    expect(you.textContent).toContain('12')
    expect(you.textContent).toContain('kevin')
    expect(screen.getByText(/14 players/)).toBeTruthy()
  })

  it('switches between net SUI and rounds', () => {
    const onBy = vi.fn()
    const { rerender } = render(<Banzuke signedIn ranking={RANKING} by="net" onBy={onBy} error={null} />)
    expect(screen.getByRole('button', { name: 'net SUI' }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: 'rounds' }))
    expect(onBy).toHaveBeenCalledWith('rounds')
    rerender(<Banzuke signedIn ranking={RANKING} by="rounds" onBy={onBy} error={null} />)
    const top = within(screen.getByRole('list', { name: 'Ranking' })).getAllByRole('listitem')
    expect(top[2].textContent).toContain('3')
    expect(top[2].textContent).toContain('rounds')
  })

  it('shows reading and error states', () => {
    const { rerender } = render(<Banzuke signedIn ranking={null} by="net" onBy={vi.fn()} error={null} />)
    expect(screen.getByText(/Reading the chain/)).toBeTruthy()
    rerender(<Banzuke signedIn ranking={null} by="net" onBy={vi.fn()} error="node down" />)
    expect(screen.getByText(/node down/)).toBeTruthy()
  })
})
