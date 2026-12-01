// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BallTray, LaunchHandle } from './PlayControls'

afterEach(cleanup)

const space = (target: Element | Window = window) => fireEvent.keyDown(target, { key: ' ', code: 'Space' })

describe('LaunchHandle', () => {
  it('shows 打つ and the bet, and plays on click', () => {
    const onPlay = vi.fn()
    render(<LaunchHandle onPlay={onPlay} betLabel="0.01 SUI" disabled={false} busy={false} keyboard />)
    const handle = screen.getByRole('button', { name: /打つ/ })
    expect(handle.textContent).toContain('0.01 SUI')
    fireEvent.click(handle)
    expect(onPlay).toHaveBeenCalledTimes(1)
  })

  it('plays on Space', () => {
    const onPlay = vi.fn()
    render(<LaunchHandle onPlay={onPlay} betLabel="0.01 SUI" disabled={false} busy={false} keyboard />)
    space()
    expect(onPlay).toHaveBeenCalledTimes(1)
  })

  it('ignores Space while disabled, outside the Play view, or held down', () => {
    const onPlay = vi.fn()
    const { rerender } = render(<LaunchHandle onPlay={onPlay} betLabel="0.01 SUI" disabled busy={false} keyboard />)
    space()
    rerender(<LaunchHandle onPlay={onPlay} betLabel="0.01 SUI" disabled={false} busy={false} keyboard={false} />)
    space()
    rerender(<LaunchHandle onPlay={onPlay} betLabel="0.01 SUI" disabled={false} busy={false} keyboard />)
    fireEvent.keyDown(window, { key: ' ', code: 'Space', repeat: true })
    expect(onPlay).not.toHaveBeenCalled()
  })

  it('ignores Space typed into a field or pressed on another button', () => {
    const onPlay = vi.fn()
    render(
      <>
        <input aria-label="Seed" />
        <button type="button">Other</button>
        <LaunchHandle onPlay={onPlay} betLabel="0.01 SUI" disabled={false} busy={false} keyboard />
      </>,
    )
    space(screen.getByLabelText('Seed'))
    space(screen.getByRole('button', { name: 'Other' }))
    expect(onPlay).not.toHaveBeenCalled()
  })

  it('is disabled with a reason, and busy while a round runs', () => {
    const { rerender } = render(
      <LaunchHandle onPlay={() => {}} betLabel="0.01 SUI" disabled busy={false} keyboard reason="Connect a wallet first" />,
    )
    const handle = screen.getByRole('button', { name: /打つ/ }) as HTMLButtonElement
    expect(handle.disabled).toBe(true)
    expect(screen.getByText('Connect a wallet first')).toBeTruthy()
    rerender(<LaunchHandle onPlay={() => {}} betLabel="0.01 SUI" disabled busy keyboard />)
    expect(handle.getAttribute('aria-busy')).toBe('true')
  })
})

describe('BallTray', () => {
  it('shows the balls still in the tray', () => {
    const { rerender } = render(<BallTray left={100} total={100} />)
    expect(screen.getByText('100/100')).toBeTruthy()
    rerender(<BallTray left={0} total={100} />)
    expect(screen.getByText('0/100')).toBeTruthy()
  })
})
