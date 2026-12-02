// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ReplayControls } from '../hooks/useRound'
import { ReplayBar } from './ReplayBar'

afterEach(cleanup)

function controls(): ReplayControls {
  return { pause: vi.fn(), resume: vi.fn(), setSpeed: vi.fn(), seek: vi.fn(), restart: vi.fn() }
}

const base = { tickHz: 120, speed: 1 as const, paused: false, tick: 240, endTick: 1200 }

describe('ReplayBar', () => {
  it('is off until a round is on the board', () => {
    render(<ReplayBar {...base} endTick={null} tick={0} controls={controls()} />)
    expect((screen.getByRole('button', { name: 'Play replay' }) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByLabelText('Replay position') as HTMLInputElement).disabled).toBe(true)
    expect(screen.getByText('0.0s / 0.0s')).toBeTruthy()
  })

  it('shows the position in seconds and seeks when the slider moves', () => {
    const c = controls()
    render(<ReplayBar {...base} controls={c} />)
    expect(screen.getByText('2.0s / 10.0s')).toBeTruthy()
    const slider = screen.getByLabelText('Replay position') as HTMLInputElement
    expect(slider.max).toBe('1200')
    expect(slider.value).toBe('240')
    fireEvent.change(slider, { target: { value: '600' } })
    expect(c.seek).toHaveBeenCalledWith(600)
  })

  it('pauses while playing and plays while paused', () => {
    const c = controls()
    const { rerender } = render(<ReplayBar {...base} controls={c} />)
    fireEvent.click(screen.getByRole('button', { name: 'Pause replay' }))
    expect(c.pause).toHaveBeenCalled()
    rerender(<ReplayBar {...base} paused controls={c} />)
    fireEvent.click(screen.getByRole('button', { name: 'Play replay' }))
    expect(c.resume).toHaveBeenCalled()
  })

  it('offers play again at the end', () => {
    const c = controls()
    render(<ReplayBar {...base} tick={1200} controls={c} />)
    fireEvent.click(screen.getByRole('button', { name: 'Play replay' }))
    expect(c.resume).toHaveBeenCalled()
  })

  it('restarts and changes speed', () => {
    const c = controls()
    render(<ReplayBar {...base} speed={4} controls={c} />)
    fireEvent.click(screen.getByRole('button', { name: 'Restart replay' }))
    expect(c.restart).toHaveBeenCalled()
    expect(screen.getByRole('button', { name: '4×' }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: '16×' }))
    expect(c.setSpeed).toHaveBeenCalledWith(16)
  })
})
