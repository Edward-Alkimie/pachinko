// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { OmikujiCard } from './OmikujiCard'

afterEach(cleanup)

const row = (label: string) => within(screen.getByRole('row', { name: new RegExp(label) }))

describe('OmikujiCard', () => {
  it('shows the wallet slot, the bet, and dashes before the round settles', () => {
    render(<OmikujiCard wallet={<button>Connect Slush</button>} betMist={10_000_000n} settlement={null} />)
    expect(screen.getByRole('heading', { name: /おみくじ/ })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Connect Slush' })).toBeTruthy()
    expect(row('BET').getByText('0.01 SUI')).toBeTruthy()
    expect(row('PAYOUT').getByText('—')).toBeTruthy()
    expect(row('NET').getByText('—')).toBeTruthy()
  })

  it('shows every settlement line and the net once the round is final', () => {
    render(
      <OmikujiCard
        wallet={null}
        betMist={10_000_000n}
        settlement={{
          lines: [
            { label: 'Bet', mist: -10_000_000n },
            { label: 'Payout', mist: 25_000_000n },
            { label: 'Bond lost', mist: -50_000_000n },
          ],
          netMist: -35_000_000n,
        }}
      />,
    )
    expect(row('BET').getByText('−0.01 SUI')).toBeTruthy()
    expect(row('PAYOUT').getByText('+0.025 SUI')).toBeTruthy()
    expect(row('BOND LOST').getByText('−0.05 SUI')).toBeTruthy()
    expect(row('NET').getByText('−0.035 SUI')).toBeTruthy()
  })
})
