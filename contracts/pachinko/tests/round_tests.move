#[test_only]
module pachinko::round_tests;

use pachinko::round::{Self, AdminCap, Game, Round};
use pachinko::test_helpers::{Self, admin};
use std::unit_test::assert_eq;
use sui::coin::Coin;
use sui::sui::SUI;
use sui::test_scenario::{Self as ts, Scenario};

const PLAYER: address = @0xB0B;
const OPERATOR: address = @0x0FE;
const BET: u64 = 1_000;
const BOND: u64 = 500;

// Status values from docs/SPEC.md §7.
const BET_LOCKED: u8 = 0;
const SEEDED: u8 = 1;
const REFUNDED: u8 = 5;

/// `round::INITIAL_SUBMIT_WINDOW_MS` and `INITIAL_TAKE_WINDOW_MS`.
const SUBMIT_WINDOW_MS: u64 = 120_000;
const TAKE_WINDOW_MS: u64 = 120_000;

#[test]
fun create_round_locks_bet_with_sequential_ids() {
    let mut scenario = test_helpers::begin();
    test_helpers::create_round(&mut scenario, PLAYER, BET);
    test_helpers::create_round(&mut scenario, PLAYER, BET);

    scenario.next_tx(PLAYER);
    let round = scenario.take_shared<Round>();
    assert_eq!(round.round_id(), 2);
    assert_eq!(round.player(), PLAYER);
    assert_eq!(round.status(), BET_LOCKED);
    assert!(round.seed().is_empty());
    assert_eq!(*round.config_version(), b"pachinko-v0.2.0".to_string());
    ts::return_shared(round);
    scenario.end();
}

#[test]
fun taking_the_round_draws_a_32_byte_seed() {
    let mut scenario = test_helpers::begin();
    test_helpers::setup_house(&mut scenario, OPERATOR, BOND);
    test_helpers::create_round(&mut scenario, PLAYER, BET);
    test_helpers::take_round(&mut scenario, OPERATOR, BOND);

    scenario.next_tx(PLAYER);
    let round = scenario.take_shared<Round>();
    assert_eq!(round.status(), SEEDED);
    assert_eq!(round.seed().length(), 32);
    ts::return_shared(round);
    scenario.end();
}

#[test]
fun new_rounds_use_updated_config_version() {
    let mut scenario = test_helpers::begin();
    scenario.next_tx(admin());
    let cap = scenario.take_from_sender<AdminCap>();
    let mut game = scenario.take_shared<Game>();
    round::set_config_version(&cap, &mut game, b"pachinko-v0.2.0".to_string());
    ts::return_shared(game);
    scenario.return_to_sender(cap);

    test_helpers::create_round(&mut scenario, PLAYER, BET);
    scenario.next_tx(PLAYER);
    let round = scenario.take_shared<Round>();
    assert_eq!(*round.config_version(), b"pachinko-v0.2.0".to_string());
    ts::return_shared(round);
    scenario.end();
}

#[test, expected_failure(abort_code = round::EZeroBet)]
fun zero_bet_aborts() {
    let mut scenario = test_helpers::begin();
    test_helpers::create_round(&mut scenario, PLAYER, 0);
    scenario.end();
}

#[test, expected_failure(abort_code = round::ESeedAlreadyDrawn)]
fun taking_twice_aborts() {
    let mut scenario = taken_round();
    test_helpers::take_round(&mut scenario, OPERATOR, BOND);
    scenario.end();
}

/// A House, a round for PLAYER, taken by OPERATOR.
fun taken_round(): Scenario {
    let mut scenario = test_helpers::begin();
    test_helpers::setup_house(&mut scenario, OPERATOR, BOND);
    test_helpers::create_round(&mut scenario, PLAYER, BET);
    test_helpers::take_round(&mut scenario, OPERATOR, BOND);
    scenario
}

// === Refund when the operator never submits (payout details: verification_tests H1) ===

#[test]
fun taking_starts_the_submit_window() {
    let mut scenario = test_helpers::begin();
    test_helpers::setup_house(&mut scenario, OPERATOR, BOND);
    test_helpers::create_round(&mut scenario, PLAYER, BET);
    test_helpers::advance_clock(&mut scenario, 5_000);
    test_helpers::take_round(&mut scenario, OPERATOR, BOND);

    scenario.next_tx(PLAYER);
    let round = scenario.take_shared<Round>();
    assert_eq!(round.submit_deadline_ms(), 5_000 + SUBMIT_WINDOW_MS);
    ts::return_shared(round);
    scenario.end();
}

#[test]
fun unsubmitted_round_is_refunded_after_the_window() {
    let mut scenario = taken_round();
    test_helpers::advance_clock(&mut scenario, SUBMIT_WINDOW_MS);
    test_helpers::refund(&mut scenario, @0xA11CE);

    scenario.next_tx(PLAYER);
    let round = scenario.take_shared<Round>();
    assert_eq!(round.status(), REFUNDED);
    ts::return_shared(round);
    let coin = scenario.take_from_sender<Coin<SUI>>();
    assert_eq!(coin.value(), BET + BOND - BOND / 10);
    scenario.return_to_sender(coin);
    scenario.end();
}

#[test, expected_failure(abort_code = round::ESubmitWindowOpen)]
fun refund_before_the_window_ends_aborts() {
    let mut scenario = taken_round();
    test_helpers::advance_clock(&mut scenario, SUBMIT_WINDOW_MS - 1);
    test_helpers::refund(&mut scenario, PLAYER);
    scenario.end();
}

#[test, expected_failure(abort_code = round::ENotSeeded)]
fun refund_before_the_round_is_taken_aborts() {
    let mut scenario = test_helpers::begin();
    test_helpers::create_round(&mut scenario, PLAYER, BET);
    test_helpers::refund(&mut scenario, PLAYER);
    scenario.end();
}

#[test, expected_failure(abort_code = round::ENotSeeded)]
fun refunding_twice_aborts() {
    let mut scenario = taken_round();
    test_helpers::advance_clock(&mut scenario, SUBMIT_WINDOW_MS);
    test_helpers::refund(&mut scenario, PLAYER);
    test_helpers::refund(&mut scenario, PLAYER);
    scenario.end();
}

#[test]
fun new_rounds_use_updated_submit_window() {
    let mut scenario = test_helpers::begin();
    test_helpers::setup_house(&mut scenario, OPERATOR, BOND);
    test_helpers::create_round(&mut scenario, PLAYER, BET); // keeps the old window
    scenario.next_tx(admin());
    let cap = scenario.take_from_sender<AdminCap>();
    let mut game = scenario.take_shared<Game>();
    round::set_submit_window(&cap, &mut game, 1_000);
    ts::return_shared(game);
    scenario.return_to_sender(cap);

    test_helpers::take_round(&mut scenario, OPERATOR, BOND);
    scenario.next_tx(PLAYER);
    let round = scenario.take_shared<Round>();
    assert_eq!(round.submit_deadline_ms(), SUBMIT_WINDOW_MS);
    ts::return_shared(round);
    scenario.end();
}

// === Reclaim when no operator takes the round ===

#[test]
fun untaken_round_is_reclaimed_after_the_take_window() {
    let mut scenario = test_helpers::begin();
    test_helpers::create_round(&mut scenario, PLAYER, BET);
    test_helpers::advance_clock(&mut scenario, TAKE_WINDOW_MS);
    test_helpers::reclaim(&mut scenario, @0xA11CE);

    scenario.next_tx(PLAYER);
    let round = scenario.take_shared<Round>();
    assert_eq!(round.status(), REFUNDED);
    assert!(round.seed().is_empty()); // nobody ever saw a seed
    ts::return_shared(round);
    let coin = scenario.take_from_sender<Coin<SUI>>();
    assert_eq!(coin.value(), BET);
    scenario.return_to_sender(coin);
    scenario.end();
}

#[test, expected_failure(abort_code = round::ETakeWindowOpen)]
fun reclaim_before_the_take_window_ends_aborts() {
    let mut scenario = test_helpers::begin();
    test_helpers::create_round(&mut scenario, PLAYER, BET);
    test_helpers::advance_clock(&mut scenario, TAKE_WINDOW_MS - 1);
    test_helpers::reclaim(&mut scenario, PLAYER);
    scenario.end();
}

#[test, expected_failure(abort_code = round::ESeedAlreadyDrawn)]
fun reclaiming_a_taken_round_aborts() {
    let mut scenario = taken_round();
    test_helpers::advance_clock(&mut scenario, TAKE_WINDOW_MS);
    test_helpers::reclaim(&mut scenario, PLAYER);
    scenario.end();
}

#[test, expected_failure(abort_code = round::ESeedAlreadyDrawn)]
fun taking_a_reclaimed_round_aborts() {
    let mut scenario = test_helpers::begin();
    test_helpers::setup_house(&mut scenario, OPERATOR, BOND);
    test_helpers::create_round(&mut scenario, PLAYER, BET);
    test_helpers::advance_clock(&mut scenario, TAKE_WINDOW_MS);
    test_helpers::reclaim(&mut scenario, PLAYER);
    test_helpers::take_round(&mut scenario, OPERATOR, BOND);
    scenario.end();
}

#[test]
fun new_rounds_use_updated_take_window() {
    let mut scenario = test_helpers::begin();
    scenario.next_tx(admin());
    let cap = scenario.take_from_sender<AdminCap>();
    let mut game = scenario.take_shared<Game>();
    round::set_take_window(&cap, &mut game, 1_000);
    ts::return_shared(game);
    scenario.return_to_sender(cap);

    test_helpers::advance_clock(&mut scenario, 50);
    test_helpers::create_round(&mut scenario, PLAYER, BET);
    scenario.next_tx(PLAYER);
    let round = scenario.take_shared<Round>();
    assert_eq!(round.take_deadline_ms(), 50 + 1_000);
    ts::return_shared(round);
    scenario.end();
}

#[test, expected_failure(abort_code = round::EZeroTakeWindow)]
fun zero_take_window_aborts() {
    let mut scenario = test_helpers::begin();
    scenario.next_tx(admin());
    let cap = scenario.take_from_sender<AdminCap>();
    let mut game = scenario.take_shared<Game>();
    round::set_take_window(&cap, &mut game, 0);
    ts::return_shared(game);
    scenario.return_to_sender(cap);
    scenario.end();
}

#[test, expected_failure(abort_code = round::EZeroSubmitWindow)]
fun zero_submit_window_aborts() {
    let mut scenario = test_helpers::begin();
    scenario.next_tx(admin());
    let cap = scenario.take_from_sender<AdminCap>();
    let mut game = scenario.take_shared<Game>();
    round::set_submit_window(&cap, &mut game, 0);
    ts::return_shared(game);
    scenario.return_to_sender(cap);
    scenario.end();
}
