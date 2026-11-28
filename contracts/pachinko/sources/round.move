/// Round module: locks a player's bet and owns the round's status (the state machine).
///
/// The seed is drawn when an operator *takes* the round (`verification::take_round`, which locks
/// the operator bond first), so no operator can see a seed without having something to lose.
/// If no operator takes the round within its take window, the player reclaims the bet
/// (`reclaim_untaken`). If the operator then never submits, `verification::refund_unsubmitted`
/// pays the player the bet and most of the operator bond (docs/CONTRACTS.md §11.4).
///
/// Everything from the take on (seed, result, challenge, payout) lives in `verification`, which
/// moves the status only through the `public(package)` transitions at the bottom of this file.
/// Status values and event fields are part of the shared interface: docs/SPEC.md §7.
module pachinko::round;

use std::string::String;
use sui::balance::Balance;
use sui::clock::Clock;
use sui::coin::{Self, Coin};
use sui::event;
use sui::sui::SUI;

// === Statuses ===

const STATUS_BET_LOCKED: u8 = 0;
const STATUS_SEEDED: u8 = 1;
const STATUS_SUBMITTED: u8 = 2;
const STATUS_CHALLENGED: u8 = 3;
const STATUS_FINALIZED: u8 = 4;
const STATUS_REFUNDED: u8 = 5;

// === Errors ===

const EZeroBet: u64 = 0;
const ESeedAlreadyDrawn: u64 = 1;
const ENotSeeded: u64 = 2;
const ENotSubmitted: u64 = 3;
const ENotChallenged: u64 = 4;
const ESubmitWindowOpen: u64 = 5;
const EZeroSubmitWindow: u64 = 6;
const ETakeWindowOpen: u64 = 7;
const EZeroTakeWindow: u64 = 8;

// === Constants ===

/// Seed length in bytes (docs/SPEC.md §2).
const SEED_BYTES: u16 = 32;
/// Physics config version for new rounds until the admin changes it (Lantern Falls,
/// `LANTERN_FALLS_CONFIG` in physics/src/v2/configV2.ts).
const INITIAL_CONFIG_VERSION: vector<u8> = b"pachinko-v0.2.0";
/// Time the operator has after the seed to submit a result, until the admin changes it: 2 minutes.
const INITIAL_SUBMIT_WINDOW_MS: u64 = 120_000;
/// Time an operator has after the bet to take the round, until the admin changes it: 2 minutes.
const INITIAL_TAKE_WINDOW_MS: u64 = 120_000;

// === Objects ===

/// Admin capability for privileged actions in this package.
public struct AdminCap has key, store { id: UID }

/// Shared singleton: hands out round ids, and the config version and windows new rounds use.
public struct Game has key {
    id: UID,
    next_round_id: u64,
    config_version: String,
    submit_window_ms: u64,
    take_window_ms: u64,
}

/// One pachinko round. Shared so the operator, challengers and the admin can act on it.
public struct Round has key {
    id: UID,
    round_id: u64,
    player: address,
    /// Physics config version the result must be computed with.
    config_version: String,
    /// Empty until the round is taken (`verification::take_round`), then 32 bytes.
    seed: vector<u8>,
    /// Locked until the round is finalized or refunded.
    bet: Balance<SUI>,
    status: u8,
    /// Copied from `Game` at creation, so nobody can change it for a round already bet on.
    submit_window_ms: u64,
    /// Set when the seed is drawn: no result by then lets anyone refund. 0 until seeded.
    submit_deadline_ms: u64,
    /// When the bet was placed.
    created_ms: u64,
    /// Copied from `Game` at creation: no operator took the round by `created_ms + take_window_ms`
    /// → the player may reclaim the bet.
    take_window_ms: u64,
}

// === Events ===

public struct RoundCreated has copy, drop {
    round: ID,
    round_id: u64,
    player: address,
    bet: u64,
    config_version: String,
}

public struct SeedDrawn has copy, drop {
    round: ID,
    round_id: u64,
    seed: vector<u8>,
    submit_deadline_ms: u64,
}

public struct Refunded has copy, drop {
    round: ID,
    round_id: u64,
    player: address,
    amount: u64,
}

fun init(ctx: &mut TxContext) {
    transfer::public_transfer(AdminCap { id: object::new(ctx) }, ctx.sender());
    transfer::share_object(Game {
        id: object::new(ctx),
        next_round_id: 1,
        config_version: INITIAL_CONFIG_VERSION.to_string(),
        submit_window_ms: INITIAL_SUBMIT_WINDOW_MS,
        take_window_ms: INITIAL_TAKE_WINDOW_MS,
    });
}

// === Player ===

/// Creates a round for the sender and locks `bet` in it (→ BET_LOCKED).
/// The seed is drawn later, when an operator takes the round, so the bet is fixed before anyone knows it.
public fun create_round(game: &mut Game, bet: Coin<SUI>, clock: &Clock, ctx: &mut TxContext) {
    let amount = bet.value();
    assert!(amount > 0, EZeroBet);

    let round_id = game.next_round_id;
    game.next_round_id = round_id + 1;

    let round = Round {
        id: object::new(ctx),
        round_id,
        player: ctx.sender(),
        config_version: game.config_version,
        seed: vector[],
        bet: bet.into_balance(),
        status: STATUS_BET_LOCKED,
        submit_window_ms: game.submit_window_ms,
        submit_deadline_ms: 0,
        created_ms: clock.timestamp_ms(),
        take_window_ms: game.take_window_ms,
    };
    event::emit(RoundCreated {
        round: object::id(&round),
        round_id,
        player: round.player,
        bet: amount,
        config_version: round.config_version,
    });
    transfer::share_object(round);
}

/// No operator took the round in time: once `created_ms + take_window_ms` has passed, returns the
/// bet to the player (BET_LOCKED → REFUNDED). Anyone may call it; the bet only ever goes to the
/// player. Nothing is bonded yet, and no seed exists, so nobody can choose rounds this way.
public fun reclaim_untaken(round: &mut Round, clock: &Clock, ctx: &mut TxContext) {
    assert!(round.status == STATUS_BET_LOCKED, ESeedAlreadyDrawn);
    assert!(clock.timestamp_ms() >= take_deadline_ms(round), ETakeWindowOpen);
    let bet = refund_bet(round);
    transfer::public_transfer(coin::from_balance(bet, ctx), round.player);
}

// === Admin ===

/// Sets the physics config version used by rounds created from now on.
public fun set_config_version(_: &AdminCap, game: &mut Game, version: String) {
    game.config_version = version;
}

/// Sets the submit window used by rounds created from now on.
public fun set_submit_window(_: &AdminCap, game: &mut Game, submit_window_ms: u64) {
    assert!(submit_window_ms > 0, EZeroSubmitWindow);
    game.submit_window_ms = submit_window_ms;
}

/// Sets the take window used by rounds created from now on.
public fun set_take_window(_: &AdminCap, game: &mut Game, take_window_ms: u64) {
    assert!(take_window_ms > 0, EZeroTakeWindow);
    game.take_window_ms = take_window_ms;
}

// === Reads ===

/// Sequential round id (input to seed derivation and the result hash).
public fun round_id(round: &Round): u64 { round.round_id }

/// Address that placed the bet and receives the payout.
public fun player(round: &Round): address { round.player }

/// Physics config version the result must be computed with.
public fun config_version(round: &Round): &String { &round.config_version }

/// Round seed: empty until the round is taken, 32 bytes after.
public fun seed(round: &Round): &vector<u8> { &round.seed }

/// Current status (values in docs/SPEC.md §7).
public fun status(round: &Round): u8 { round.status }

/// When the bet becomes refundable if no result was submitted (0 until seeded).
public fun submit_deadline_ms(round: &Round): u64 { round.submit_deadline_ms }

/// When the player may reclaim the bet if no operator has taken the round.
public fun take_deadline_ms(round: &Round): u64 { round.created_ms + round.take_window_ms }

// === Transitions for `verification` ===

/// UID for `verification`'s dynamic field (the submitted result).
public(package) fun uid(round: &Round): &UID { &round.id }

/// Mutable UID for `verification`'s dynamic field (the submitted result).
public(package) fun uid_mut(round: &mut Round): &mut UID { &mut round.id }

/// BET_LOCKED → SEEDED: stores the seed and starts the submit window (`verification::take_round`).
public(package) fun mark_seeded(round: &mut Round, seed: vector<u8>, clock: &Clock) {
    assert!(round.status == STATUS_BET_LOCKED, ESeedAlreadyDrawn);
    assert!(seed.length() == (SEED_BYTES as u64), ESeedAlreadyDrawn);
    round.seed = seed;
    round.status = STATUS_SEEDED;
    round.submit_deadline_ms = clock.timestamp_ms() + round.submit_window_ms;
    event::emit(SeedDrawn {
        round: object::id(round),
        round_id: round.round_id,
        seed: round.seed,
        submit_deadline_ms: round.submit_deadline_ms,
    });
}

/// SEEDED → REFUNDED once the submit deadline has passed with no result. Releases the bet for
/// `verification::refund_unsubmitted` (which adds the operator bond).
public(package) fun mark_refunded(round: &mut Round, clock: &Clock): Balance<SUI> {
    assert!(round.status == STATUS_SEEDED, ENotSeeded);
    assert!(clock.timestamp_ms() >= round.submit_deadline_ms, ESubmitWindowOpen);
    refund_bet(round)
}

/// → REFUNDED: takes the bet out and emits `Refunded` (amount = the bet).
fun refund_bet(round: &mut Round): Balance<SUI> {
    round.status = STATUS_REFUNDED;
    let bet = round.bet.withdraw_all();
    event::emit(Refunded { round: object::id(round), round_id: round.round_id, player: round.player, amount: bet.value() });
    bet
}

/// SEEDED → SUBMITTED.
public(package) fun mark_submitted(round: &mut Round) {
    assert!(round.status == STATUS_SEEDED, ENotSeeded);
    round.status = STATUS_SUBMITTED;
}

/// SUBMITTED → CHALLENGED.
public(package) fun mark_challenged(round: &mut Round) {
    assert!(round.status == STATUS_SUBMITTED, ENotSubmitted);
    round.status = STATUS_CHALLENGED;
}

/// SUBMITTED → FINALIZED (window passed, no challenge). Releases the locked bet.
public(package) fun finalize_unchallenged(round: &mut Round): Balance<SUI> {
    assert!(round.status == STATUS_SUBMITTED, ENotSubmitted);
    round.status = STATUS_FINALIZED;
    round.bet.withdraw_all()
}

/// CHALLENGED → FINALIZED (dispute settled). Releases the locked bet.
public(package) fun finalize_disputed(round: &mut Round): Balance<SUI> {
    assert!(round.status == STATUS_CHALLENGED, ENotChallenged);
    round.status = STATUS_FINALIZED;
    round.bet.withdraw_all()
}

// === Test helpers ===

#[test_only]
public fun init_for_testing(ctx: &mut TxContext) { init(ctx) }
