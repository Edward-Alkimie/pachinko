/**
 * Arcade mode: Lantern Falls played live, for free credits, with the Godot prototype's economy
 * (main.gd spawn_marble [1416], finish_marble [1458], pay_pattern [1538], storm_pocket [1547]).
 * Not verifiable (the player decides when to launch), so nothing here touches the chain.
 *
 * Physics: physics v2's steppable machine. Scoring: physics v2's scorer in `pool` jackpot mode;
 * this module turns its basis points into credits (× the marble's bet) and pays the pool.
 */
import {
  FLAG_BLESSED,
  LANTERN_FALLS_CONFIG,
  ballStream,
  createMachineV2,
  createScorer,
  payRulesFor,
  type BallRecord,
  type BallScore,
  type BonusEvent,
  type FrameV2,
  type MachineConfigV2,
  type MachineV2,
  type PatternHit,
  type PatternName,
  type PayRules,
  type Scorer,
} from '@pachinko/physics'

/** Pay rules for the arcade: the Godot values, jackpot = the growing pool. */
export const ARCADE_RULES: PayRules = { ...payRulesFor(LANTERN_FALLS_CONFIG), jackpot: { mode: 'pool' } }

const BPS = 10_000
const PATTERN_TITLES: Record<PatternName, string> = {
  twinDragons: 'TWIN DRAGONS',
  mirror: 'MIRROR',
  staircase: 'STAIRCASE',
  wings: 'DRAGON WINGS',
  fullMoon: 'FULL MOON',
  jackpot: 'GRAND LANTERN JACKPOT',
}

export type BannerTone = 'lantern' | 'storm' | 'calm' | 'pattern' | 'jackpot'

export interface Banner {
  readonly text: string
  readonly tone: BannerTone
  /** How long Godot shows it, in seconds. */
  readonly seconds: number
}

export interface ArcadeState {
  readonly credits: number
  readonly bet: number
  readonly jackpot: number
  readonly inPlay: number
  readonly lanterns: number
  readonly lanternsForStorm: number
  readonly storm: boolean
  readonly stormLeft: number
  /** Credits won since the storm started. */
  readonly stormTotal: number
  /** Pockets hit during this storm (the rune row). */
  readonly litPockets: readonly boolean[]
  readonly testMode: boolean
  readonly pocketCounts: readonly number[]
  readonly totalLanded: number
  /** Main hint line (Godot `ui_msg`). */
  readonly message: string
  /** What just happened (Godot `ui_last`). */
  readonly last: string
}

export interface ArcadeLanding {
  readonly ballId: number
  readonly pocket: number
  /** Credits won by this marble, patterns and jackpot included. */
  readonly win: number
  readonly ball: BallScore
  readonly patterns: readonly PatternHit[]
}

export interface ArcadeEvents {
  readonly landings: readonly ArcadeLanding[]
  readonly banners: readonly Banner[]
  readonly bonuses: readonly BonusEvent[]
  readonly lost: number
}

export interface Arcade {
  readonly state: ArcadeState
  /** Launches a marble now if credits and the 12-in-play limit allow (true if it did). */
  fire(): boolean
  /** Space held (true) or released (false): auto-fires every `autofire_delay`. */
  setTrigger(held: boolean): void
  changeBet(delta: number): void
  toggleTest(): void
  clearStats(): void
  /** R: new game (credits, jackpot, lanterns reset; marbles cleared). */
  reset(): void
  /** One physics tick. */
  step(): ArcadeEvents
  snapshot(): FrameV2
  free(): void
}

/** Credits a landed marble wins (main.gd): base × bet, bonus × bet rounded, patterns × bet, the jackpot pool. */
export function winCredits(
  ball: BallScore,
  patterns: readonly PatternHit[],
  bet: number,
  jackpotPool: number,
): { readonly win: number; readonly jackpot: boolean } {
  let win = Math.round((ball.baseBps * bet) / BPS) + Math.round((ball.bonusBps * bet) / BPS)
  let jackpot = false
  for (const p of patterns) {
    if (p.pattern === 'jackpot') {
      win += jackpotPool
      jackpot = true
    } else {
      win += Math.round((p.bps * bet) / BPS)
    }
  }
  return { win, jackpot }
}

const BONUS_TEXT: Record<BonusEvent['kind'], string> = {
  rune: 'Rune boost!',
  jump: 'SKY JUMP cleared!',
  portal: "Through the Wizard's portal — the HOARD now pays double",
}

export function createArcade(config: MachineConfigV2, seed: Uint8Array, rules: PayRules = ARCADE_RULES): Arcade {
  const s = config.layout.settings
  const pockets = config.layout.sensors.pockets.length
  const hoard = config.layout.hoardPocket
  const autofireTicks = config.timing.launchIntervalTicks
  const bonusPoints: Record<BonusEvent['kind'], number> = {
    rune: config.rules.runeBonus,
    jump: config.rules.jumpBonus,
    portal: config.rules.portalBonus,
  }
  const firstMessage = 'Press SPACE to launch. Hold it to keep firing.'
  const firstLast = `Land in the HOARD ${s.hoard_hits_for_storm} times to call the storm.`

  let machine: MachineV2 = createMachineV2(config)
  let scorer: Scorer = createScorer(rules)
  let nextBall = 0
  let cooldown = 0
  let trigger = false
  const betOf = new Map<number, number>()

  let credits = s.starting_credits
  let bet = 1
  let jackpot = s.jackpot_seed
  let stormTotal = 0
  let lit: readonly boolean[] = new Array<boolean>(pockets).fill(false)
  let testMode = false
  let pocketCounts: readonly number[] = new Array<number>(pockets).fill(0)
  let totalLanded = 0
  let message = firstMessage
  let last = firstLast

  const fire = (): boolean => {
    if (!machine.canLaunch()) return false
    if (!testMode) {
      if (credits < bet) {
        message = 'Not enough credits — lower your bet (↓) or press R.'
        return false
      }
      credits -= bet
      jackpot += Math.ceil(bet * s.jackpot_feed)
    }
    const id = nextBall++
    betOf.set(id, bet)
    machine.launch(id, ballStream(seed, 0n, id))
    return true
  }

  const land = (ballId: number, record: BallRecord, banners: Banner[]): ArcadeLanding => {
    const marbleBet = betOf.get(ballId) ?? bet
    betOf.delete(ballId)
    const wasStorm = scorer.state.storm
    const { ball, patterns } = scorer.land(ballId, record)
    const { win, jackpot: hitJackpot } = winCredits(ball, patterns, marbleBet, jackpot)
    credits += win
    pocketCounts = pocketCounts.map((n, i) => (i === ball.pocket ? n + 1 : n))
    totalLanded++

    const isHoard = ball.pocket === hoard
    const what =
      isHoard && (record.flags & FLAG_BLESSED) !== 0
        ? "HOARD with the Wizard's blessing ×2"
        : wasStorm
          ? isHoard
            ? 'HOARD'
            : `Slot ${s.storm_pocket_values[ball.pocket]}`
          : isHoard
            ? 'HOARD catch'
            : null
    last = win > 0 && what ? `${what} — won ${win}` : 'OUT — the marble drops through.'

    if (wasStorm) {
      stormTotal += win
      lit = lit.map((on, i) => on || i === ball.pocket)
      for (const p of patterns) {
        if (p.pattern === 'jackpot') {
          banners.push({ text: `★ GRAND LANTERN JACKPOT ★  +${jackpot}`, tone: 'jackpot', seconds: 5 })
          last = `JACKPOT! The whole pool is yours: ${jackpot}`
        } else {
          const mult = p.bps / BPS
          const paid = Math.round(mult * marbleBet)
          banners.push({ text: `${PATTERN_TITLES[p.pattern]}  ×${mult}  (+${paid})`, tone: 'pattern', seconds: 2.4 })
          last = `${PATTERN_TITLES[p.pattern]}! ${mult} × bet = ${paid}`
        }
      }
      if (hitJackpot) jackpot = s.jackpot_seed
      if (!scorer.state.storm) {
        banners.push({ text: `The storm passes — you won ${stormTotal}`, tone: 'calm', seconds: 3 })
        message = 'Calm returns. Light the tower again to call the next storm.'
        lit = lit.map(() => false)
      }
    } else if (isHoard) {
      if (scorer.state.storm) {
        stormTotal = 0
        lit = lit.map(() => false)
        banners.push({ text: '⚡ THE STORM AWAKENS ⚡', tone: 'storm', seconds: 3 })
        message = 'Every pocket pays. Land patterns for 10–20× your bet. HOARD three times in a row wins the JACKPOT!'
      } else {
        const lanterns = scorer.state.lanterns
        banners.push({ text: `Lantern ${lanterns} lit!`, tone: 'lantern', seconds: 1.6 })
        message = `${s.hoard_hits_for_storm - lanterns} more HOARD hit(s) to call the storm.`
      }
    }
    return { ballId, pocket: ball.pocket, win, ball, patterns }
  }

  return {
    get state(): ArcadeState {
      const st = scorer.state
      return {
        credits,
        bet,
        jackpot,
        inPlay: machine.inPlay,
        lanterns: st.lanterns,
        lanternsForStorm: s.hoard_hits_for_storm,
        storm: st.storm,
        stormLeft: st.stormLeft,
        stormTotal,
        litPockets: lit,
        testMode,
        pocketCounts,
        totalLanded,
        message,
        last,
      }
    },
    fire,
    setTrigger(held) {
      trigger = held
    },
    changeBet(delta) {
      bet = Math.min(s.max_bet, Math.max(1, bet + delta))
    },
    toggleTest() {
      testMode = !testMode
      message = testMode ? 'TEST MODE: free marbles, auto-fire, 4× speed. Press T to stop.' : 'Test mode off.'
    },
    clearStats() {
      pocketCounts = pocketCounts.map(() => 0)
      totalLanded = 0
    },
    reset() {
      machine.free()
      machine = createMachineV2(config)
      scorer = createScorer(rules)
      betOf.clear()
      cooldown = 0
      credits = s.starting_credits
      jackpot = s.jackpot_seed
      stormTotal = 0
      lit = lit.map(() => false)
      message = firstMessage
      last = firstLast
    },
    step() {
      cooldown--
      if ((trigger || testMode) && cooldown <= 0) {
        fire()
        cooldown = autofireTicks
      }
      const events = machine.step()
      const banners: Banner[] = []
      for (const b of events.bonuses) last = `${BONUS_TEXT[b.kind]}  (+${bonusPoints[b.kind]} × bet)`
      for (const l of events.lost) betOf.delete(l.ballId)
      if (events.lost.length > 0) last = 'A marble got lost in the machine.'
      const landings = events.landed.map((l) => land(l.ballId, l.record, banners))
      return { landings, banners, bonuses: events.bonuses, lost: events.lost.length }
    },
    snapshot: () => machine.snapshot(),
    free: () => machine.free(),
  }
}
