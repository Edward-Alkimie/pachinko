// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BetPicker } from './BetPicker'

afterEach(cleanup)

const props = { bet: 10_000_000n, max: 60_000_000n, loading: false, disabled: false }

describe('BetPicker', () => {
  it('picks a preset, with no message while the bet is fine', () => {
    const onBet = vi.fn()
    render(<BetPicker {...props} onBet={onBet} />)
    expect(screen.getByRole('button', { name: '0.01' }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: '0.05' }))
    expect(onBet).toHaveBeenLastCalledWith(50_000_000n)
    expect(screen.getByRole('status').textContent).toBe('')
  })

  it('reads a custom amount, and null for something that is not a number', () => {
    const onBet = vi.fn()
    render(<BetPicker {...props} onBet={onBet} />)
    const input = screen.getByLabelText('Custom bet in SUI')
    fireEvent.change(input, { target: { value: '0.025' } })
    expect(onBet).toHaveBeenLastCalledWith(25_000_000n)
    fireEvent.change(input, { target: { value: 'abc' } })
    expect(onBet).toHaveBeenLastCalledWith(null)
  })

  it('rejects a bet above what the house can cover', () => {
    render(<BetPicker {...props} bet={100_000_000n} onBet={() => {}} />)
    const chip = screen.getByRole('button', { name: '0.1' })
    expect(chip.getAttribute('aria-invalid')).toBe('true')
    expect(screen.getByRole('status').textContent).toBe('Bet too high')
  })

  it('is locked while a round is in flight', () => {
    render(<BetPicker {...props} disabled onBet={() => {}} />)
    expect((screen.getByRole('button', { name: '0.01' }) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByLabelText('Custom bet in SUI') as HTMLInputElement).disabled).toBe(true)
  })
})
