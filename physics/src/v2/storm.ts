/**
 * Calm skies / storm mode (docs/SPEC.md §8.4, main.gd finish_marble / start_storm / end_storm).
 * The physics needs it too: in a storm the gear turns faster and the dragon breathes more often.
 *
 * - calm: each HOARD landing lights a lantern; at `hitsForStorm` lanterns the storm starts.
 * - storm: lasts `stormMarbles` landings, then calm returns and the lanterns go out.
 * Lost marbles are not landings and change nothing.
 */
export interface StormState {
  readonly lanterns: number
  readonly storm: boolean
  /** Landings left in the current storm (0 when calm). */
  readonly stormLeft: number
}

export interface StormRules {
  readonly hoardPocket: number
  readonly hitsForStorm: number
  readonly stormMarbles: number
}

export const CALM: StormState = { lanterns: 0, storm: false, stormLeft: 0 }

/** State after a marble lands in `pocket`. */
export function afterLanding(state: StormState, pocket: number, rules: StormRules): StormState {
  if (state.storm) {
    const left = state.stormLeft - 1
    return left > 0 ? { ...state, stormLeft: left } : CALM
  }
  if (pocket !== rules.hoardPocket) return state
  const lanterns = state.lanterns + 1
  return lanterns >= rules.hitsForStorm
    ? { lanterns, storm: true, stormLeft: rules.stormMarbles }
    : { ...state, lanterns }
}
