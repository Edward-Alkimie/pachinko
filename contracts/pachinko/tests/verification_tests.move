#[test_only]
module pachinko::verification_tests;

use pachinko::committee;
use pachinko::round::{Self, AdminCap, Round};
use pachinko::scoring;
use pachinko::test_helpers::{Self, admin};
use pachinko::verification::{Self, House, OperatorCap};
use std::unit_test::assert_eq;
use sui::clock::Clock;
use sui::random::Random;
use sui::coin::{Self, Coin};
use sui::sui::SUI;
use sui::test_scenario::{Self as ts, Scenario};

const PLAYER: address = @0xB0B;
const OPERATOR: address = @0x0FE;
const CHALLENGER: address = @0xC4A1;

const BET: u64 = 1_000;
const HOUSE_FUNDS: u64 = 1_000_000;
const OPERATOR_BOND: u64 = 500;
const CHALLENGER_BOND: u64 = 300;
const WINDOW_MS: u64 = 60_000;
const VERIFIER_STAKE: u64 = 1_000;
const VOTE_WINDOW_MS: u64 = 120_000;
const BALLS: u64 = 4;
/// `round::INITIAL_SUBMIT_WINDOW_MS`.
const SUBMIT_WINDOW_MS: u64 = 120_000;

// Status value from docs/SPEC.md §7.
const FINALIZED: u8 = 4;

/// Staked verifiers in the pool (the committee draws 3 of them).
fun verifiers(): vector<address> { vector[@0x51, @0x52, @0x53, @0x54] }

/// The result the arbiter confirms (calm skies, Godot pay table): HOARD 6× + pocket 0 (pays
/// nothing in calm) + blessed HOARD 12× with 2 bonus points (1×) + a lost ball = 19× over 4
/// balls → 4.75 × BET (TypeScript `scoreRound` gives the same 190 000 bps).
fun honest_balls(): vector<u8> { x"030000000000640000000000006503020100000066ff0100ffffffff" }

const HONEST_PAYOUT: u64 = 4_750;

/// A forged result: every ball in HOARD (4 × 6× → 6 × BET).
fun forged_balls(): vector<u8> { x"03000000000064030000000000650300000000006603000000000067" }

// === Scenario steps ===

/// Package, operator cap, funded house, and one seeded round for PLAYER.
fun setup(): Scenario {
    let mut scenario = test_helpers::begin();
    scenario.next_tx(admin());
    let cap = scenario.take_from_sender<AdminCap>();
    verification::issue_operator_cap(&cap, OPERATOR, scenario.ctx());
    verification::create_house(
        &cap,
        test_helpers::lantern_rules(),
        BALLS,
        OPERATOR_BOND,
        CHALLENGER_BOND,
        WINDOW_MS,
        VERIFIER_STAKE,
        VOTE_WINDOW_MS,
        scenario.ctx(),
    );
    scenario.return_to_sender(cap);

    scenario.next_tx(admin());
    let mut house = scenario.take_shared<House>();
    verification::fund_house(&mut house, coin::mint_for_testing(HOUSE_FUNDS, scenario.ctx()));
    ts::return_shared(house);

    test_helpers::create_round(&mut scenario, PLAYER, BET);
    test_helpers::take_round(&mut scenario, OPERATOR, OPERATOR_BOND);
    scenario
}

/// Hash the round would accept for `balls`.
fun hash_for(round: &Round, balls: &vector<u8>): vector<u8> {
    verification::result_hash(round.config_version(), round.seed(), round.round_id(), balls)
}

/// OPERATOR submits `balls` with their correct hash and the right bond.
fun submit(scenario: &mut Scenario, balls: vector<u8>) {
    scenario.next_tx(OPERATOR);
    let round = scenario.take_shared<Round>();
    let hash = hash_for(&round, &balls);
    ts::return_shared(round);
    submit_raw(scenario, OPERATOR, balls, hash);
}

/// `operator` submits exactly what is given (the bond was locked when the round was taken).
fun submit_raw(scenario: &mut Scenario, operator: address, balls: vector<u8>, hash: vector<u8>) {
    scenario.next_tx(operator);
    let cap = scenario.take_from_sender<OperatorCap>();
    let mut round = scenario.take_shared<Round>();
    let house = scenario.take_shared<House>();
    let clock = scenario.take_shared<Clock>();
    verification::submit_result(
        &cap,
        &mut round,
        &house,
        balls,
        hash,
        &clock,
        scenario.ctx(),
    );
    ts::return_shared(clock);
    ts::return_shared(house);
    ts::return_shared(round);
    scenario.return_to_sender(cap);
}

fun challenge(scenario: &mut Scenario) {
    scenario.next_tx(CHALLENGER);
    let mut round = scenario.take_shared<Round>();
    let house = scenario.take_shared<House>();
    let clock = scenario.take_shared<Clock>();
    verification::challenge(
        &mut round,
        &house,
        coin::mint_for_testing(CHALLENGER_BOND, scenario.ctx()),
        &clock,
        scenario.ctx(),
    );
    ts::return_shared(clock);
    ts::return_shared(house);
    ts::return_shared(round);
}

fun finalize(scenario: &mut Scenario) {
    scenario.next_tx(PLAYER);
    let mut round = scenario.take_shared<Round>();
    let mut house = scenario.take_shared<House>();
    let clock = scenario.take_shared<Clock>();
    verification::finalize(&mut round, &mut house, &clock, scenario.ctx());
    ts::return_shared(clock);
    ts::return_shared(house);
    ts::return_shared(round);
}

/// The admin fallback, once the vote deadline has passed.
fun resolve(scenario: &mut Scenario, correct_balls: vector<u8>) {
    test_helpers::advance_clock(scenario, VOTE_WINDOW_MS);
    resolve_now(scenario, correct_balls);
}

fun resolve_now(scenario: &mut Scenario, correct_balls: vector<u8>) {
    scenario.next_tx(admin());
    let cap = scenario.take_from_sender<AdminCap>();
    let mut round = scenario.take_shared<Round>();
    let mut house = scenario.take_shared<House>();
    let clock = scenario.take_shared<Clock>();
    verification::resolve_by_admin(&cap, &mut round, &mut house, correct_balls, &clock, scenario.ctx());
    ts::return_shared(clock);
    ts::return_shared(house);
    ts::return_shared(round);
    scenario.return_to_sender(cap);
}

/// `who` joins the verifier pool with `stake` MIST.
fun join_pool(scenario: &mut Scenario, who: address, stake: u64) {
    scenario.next_tx(who);
    let mut house = scenario.take_shared<House>();
    verification::join_pool(&mut house, coin::mint_for_testing(stake, scenario.ctx()), scenario.ctx());
    ts::return_shared(house);
}

fun join_all_verifiers(scenario: &mut Scenario) {
    verifiers().do!(|v| join_pool(scenario, v, VERIFIER_STAKE));
}

/// Anyone draws the committee of the challenged round; returns it.
fun select_committee(scenario: &mut Scenario): vector<address> {
    scenario.next_tx(PLAYER);
    let mut round = scenario.take_shared<Round>();
    let mut house = scenario.take_shared<House>();
    let random = scenario.take_shared<Random>();
    let clock = scenario.take_shared<Clock>();
    verification::select_committee(&mut round, &mut house, &random, &clock, scenario.ctx());
    let drawn = *verification::dispute(&round).committee();
    ts::return_shared(clock);
    ts::return_shared(random);
    ts::return_shared(house);
    ts::return_shared(round);
    drawn
}

fun vote(scenario: &mut Scenario, voter: address, balls: vector<u8>) {
    scenario.next_tx(voter);
    let mut round = scenario.take_shared<Round>();
    let mut house = scenario.take_shared<House>();
    let clock = scenario.take_shared<Clock>();
    verification::vote(&mut round, &mut house, balls, &clock, scenario.ctx());
    ts::return_shared(clock);
    ts::return_shared(house);
    ts::return_shared(round);
}

/// Setup + 4 staked verifiers, a forged or honest submission, a challenge, and the drawn committee.
fun challenged_with_committee(balls: vector<u8>): (Scenario, vector<address>) {
    let mut scenario = setup();
    join_all_verifiers(&mut scenario);
    submit(&mut scenario, balls);
    challenge(&mut scenario);
    let drawn = select_committee(&mut scenario);
    (scenario, drawn)
}

fun treasury(scenario: &mut Scenario): u64 {
    scenario.next_tx(admin());
    let house = scenario.take_shared<House>();
    let value = house.treasury_value();
    ts::return_shared(house);
    value
}

fun pool_members(scenario: &mut Scenario): vector<address> {
    scenario.next_tx(admin());
    let house = scenario.take_shared<House>();
    let members = *verification::pool(&house).members();
    ts::return_shared(house);
    members
}

// === Checks ===

/// The most recent coin `owner` received has `value` MIST.
fun assert_received(scenario: &mut Scenario, owner: address, value: u64) {
    scenario.next_tx(owner);
    let coin = scenario.take_from_sender<Coin<SUI>>();
    assert_eq!(coin.value(), value);
    scenario.return_to_sender(coin);
}

/// Round is final, stores the honest result, and the house paid exactly `HONEST_PAYOUT`.
fun assert_settled_honestly(scenario: &mut Scenario) {
    scenario.next_tx(admin());
    let round = scenario.take_shared<Round>();
    let house = scenario.take_shared<House>();
    assert_eq!(round.status(), FINALIZED);
    assert_eq!(*verification::submitted_hash(&round), hash_for(&round, &honest_balls()));
    assert_eq!(house.treasury_value(), HOUSE_FUNDS + BET - HONEST_PAYOUT);
    ts::return_shared(house);
    ts::return_shared(round);
    assert_received(scenario, PLAYER, HONEST_PAYOUT);
}

// === Result hash matches physics ===

#[test]
fun result_hash_matches_physics_golden_fixture() {
    // Physics v2 golden fixture (docs/SPEC.md §8.4): seed 000102…1f, round 1, pachinko-v0.2.0.
    let balls = x"ff0502ffffffff04060200000a7305050200000b0c06060200000b0905050200000abe02050200000a2e05050200000a9303060200000a2805060200000b4105060200000afd05060200000b5405050200000b9f060a03000018cd01070300001825050502000014240605020000127a050602000014ba03090300001a4e030a0300001a1101050200001290040502000014e901060200001484060602000013c705060200001b7703050200001b4406050200001c0dff0502ffffffff04060200001dad06050200001e5d01060200001de105060200001df10406020000220301050200002345050602000023ff0405020000218b0606020000240c020903000029e6020502000024c1ff0a03ffffffff03050200002618030602000026d70506020000283504060200002af4ff0c03ffffffff060803000032a80108030000310601050200002ed705060200002cab00060200002d810605020000301c010703000031d701070300003497050602000033760506020000334d010703000039130405020000387503080300003a7d05080300003b6c0505020000375e05060200003e0b05060200003b7403050200003f8906060200003e2801050200003cb403060200003cbb05060200003ecd05060200004223030502000040c20005020000426801060200004703050602000044b40506020000445401080300004a850506020000454f0405020000486403080300004dc301060200004774040502000048db050502000049c504050200004b0506050200004b3804080300004eb504060200004e4401080300005408040602000050b906060200005163040602000053290506020000520402080300005608010502000053f205080300005828050a0300005ab4ff0a03ffffffff030602000057fa06080300005bd10306020000591702060200005bef05060200005b3505060200005d9605060200005c70";
    let hash = verification::result_hash(
        &b"pachinko-v0.2.0".to_string(),
        &x"000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f",
        1,
        &balls,
    );
    assert_eq!(hash, x"26585731fdf7e945958d410c05e4b5e189bb4426ae1912703c67dd1fc640df9c");
}

#[test]
fun result_hash_matches_physics_for_a_lost_ball() {
    // hashRoundResultV2({ version: 'pachinko-v0.2.0', seed: 000102…1f, roundId: 7n, balls: honest })
    let hash = verification::result_hash(
        &b"pachinko-v0.2.0".to_string(),
        &x"000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f",
        7,
        &honest_balls(),
    );
    assert_eq!(hash, x"431bc7a5f7a60a3ece4f32e22aeb60a518840bb923e94a785ade3c7dba4f4dcc");
}

// === Full rounds ===

#[test]
fun honest_round_pays_player_and_returns_operator_bond() {
    let mut scenario = setup();
    submit(&mut scenario, honest_balls());
    test_helpers::advance_clock(&mut scenario, WINDOW_MS);
    finalize(&mut scenario);

    assert_settled_honestly(&mut scenario);
    assert_received(&mut scenario, OPERATOR, OPERATOR_BOND);
    scenario.end();
}

#[test]
fun forged_result_is_caught_by_challenge() {
    let mut scenario = setup();
    submit(&mut scenario, forged_balls());
    challenge(&mut scenario);
    resolve(&mut scenario, honest_balls());

    // Player is paid from the correct result, not the forged jackpot.
    assert_settled_honestly(&mut scenario);
    assert_received(&mut scenario, CHALLENGER, CHALLENGER_BOND + OPERATOR_BOND);
    scenario.end();
}

#[test]
fun false_challenge_loses_its_bond() {
    let mut scenario = setup();
    submit(&mut scenario, honest_balls());
    challenge(&mut scenario);
    resolve(&mut scenario, honest_balls());

    assert_settled_honestly(&mut scenario);
    assert_received(&mut scenario, OPERATOR, OPERATOR_BOND + CHALLENGER_BOND);
    scenario.end();
}

// === Invalid submissions ===

#[test, expected_failure(abort_code = verification::EHashMismatch)]
fun submit_with_wrong_hash_aborts() {
    let mut scenario = setup();
    scenario.next_tx(OPERATOR);
    let round = scenario.take_shared<Round>();
    let other_hash = hash_for(&round, &forged_balls());
    ts::return_shared(round);
    submit_raw(&mut scenario, OPERATOR, honest_balls(), other_hash);
    scenario.end();
}

#[test, expected_failure(abort_code = verification::EWrongBallCount)]
fun submit_with_wrong_ball_count_aborts() {
    let mut scenario = setup();
    submit(&mut scenario, x"030000000000640000000000006503020100000066"); // 3 balls
    scenario.end();
}

#[test, expected_failure(abort_code = scoring::EInvalidBalls)]
fun submit_with_unknown_pocket_aborts() {
    let mut scenario = setup();
    submit(&mut scenario, x"030000000000640000000000006503020100000066070000ffffffff");
    scenario.end();
}

#[test, expected_failure(abort_code = verification::EWrongBond)]
fun take_with_wrong_bond_aborts() {
    let mut scenario = setup();
    test_helpers::create_round(&mut scenario, PLAYER, BET);
    test_helpers::take_round(&mut scenario, OPERATOR, OPERATOR_BOND - 1);
    scenario.end();
}

#[test, expected_failure(abort_code = verification::EWrongOperator)]
fun only_the_operator_that_took_the_round_may_submit() {
    let mut scenario = setup();
    let other: address = @0x0F2;
    scenario.next_tx(admin());
    let cap = scenario.take_from_sender<AdminCap>();
    verification::issue_operator_cap(&cap, other, scenario.ctx());
    scenario.return_to_sender(cap);
    scenario.next_tx(other);
    let round = scenario.take_shared<Round>();
    let hash = hash_for(&round, &honest_balls());
    ts::return_shared(round);
    submit_raw(&mut scenario, other, honest_balls(), hash);
    scenario.end();
}

// === Wrong state / wrong time ===

#[test, expected_failure(abort_code = round::ENotSeeded)]
fun submit_before_seed_aborts() {
    let mut scenario = setup();
    test_helpers::create_round(&mut scenario, PLAYER, BET); // newest round has no seed yet
    submit_raw(&mut scenario, OPERATOR, honest_balls(), vector[]);
    scenario.end();
}

#[test, expected_failure(abort_code = round::ENotSeeded)]
fun submitting_twice_aborts() {
    let mut scenario = setup();
    submit(&mut scenario, honest_balls());
    submit(&mut scenario, honest_balls());
    scenario.end();
}

#[test, expected_failure(abort_code = round::ENotSeeded)]
fun submit_after_refund_aborts() {
    let mut scenario = setup();
    test_helpers::advance_clock(&mut scenario, SUBMIT_WINDOW_MS);
    test_helpers::refund(&mut scenario, PLAYER);
    submit(&mut scenario, honest_balls());
    scenario.end();
}

#[test, expected_failure(abort_code = verification::EWindowClosed)]
fun challenge_after_window_aborts() {
    let mut scenario = setup();
    submit(&mut scenario, forged_balls());
    test_helpers::advance_clock(&mut scenario, WINDOW_MS);
    challenge(&mut scenario);
    scenario.end();
}

#[test, expected_failure(abort_code = round::ENotSubmitted)]
fun second_challenge_aborts() {
    let mut scenario = setup();
    submit(&mut scenario, forged_balls());
    challenge(&mut scenario);
    challenge(&mut scenario);
    scenario.end();
}

#[test, expected_failure(abort_code = verification::EWindowOpen)]
fun finalize_during_window_aborts() {
    let mut scenario = setup();
    submit(&mut scenario, honest_balls());
    test_helpers::advance_clock(&mut scenario, WINDOW_MS - 1);
    finalize(&mut scenario);
    scenario.end();
}

#[test, expected_failure(abort_code = round::ENotSubmitted)]
fun finalize_while_challenged_aborts() {
    let mut scenario = setup();
    submit(&mut scenario, forged_balls());
    challenge(&mut scenario);
    test_helpers::advance_clock(&mut scenario, WINDOW_MS);
    finalize(&mut scenario);
    scenario.end();
}

#[test, expected_failure(abort_code = round::ENotSubmitted)]
fun finalizing_twice_aborts() {
    let mut scenario = setup();
    submit(&mut scenario, honest_balls());
    test_helpers::advance_clock(&mut scenario, WINDOW_MS);
    finalize(&mut scenario);
    finalize(&mut scenario);
    scenario.end();
}

#[test, expected_failure(abort_code = verification::ENoDispute)]
fun resolve_without_challenge_aborts() {
    let mut scenario = setup();
    submit(&mut scenario, honest_balls());
    resolve(&mut scenario, honest_balls());
    scenario.end();
}

// === H1: an operator that withholds a result loses its bond ===

#[test]
fun withholding_a_result_costs_the_operator_its_bond() {
    let mut scenario = setup();
    // The operator saw the seed (a losing round for the house) and never submits.
    test_helpers::advance_clock(&mut scenario, SUBMIT_WINDOW_MS);
    test_helpers::refund(&mut scenario, CHALLENGER);
    // The player gets the bet back and 90 % of the operator bond; the sender of the refund, 10 %.
    assert_received(&mut scenario, PLAYER, BET + OPERATOR_BOND - OPERATOR_BOND / 10);
    assert_received(&mut scenario, CHALLENGER, OPERATOR_BOND / 10);
    scenario.end();
}

// === Payout ===

#[test, expected_failure(abort_code = verification::EHouseInsolvent)]
fun finalize_aborts_when_house_cannot_pay() {
    let mut scenario = setup();
    scenario.next_tx(admin());
    let cap = scenario.take_from_sender<AdminCap>();
    let mut house = scenario.take_shared<House>();
    verification::withdraw_house(&cap, &mut house, HOUSE_FUNDS, scenario.ctx()).burn_for_testing();
    ts::return_shared(house);
    scenario.return_to_sender(cap);

    submit(&mut scenario, forged_balls()); // pays 6 × BET, house only has the bet
    test_helpers::advance_clock(&mut scenario, WINDOW_MS);
    finalize(&mut scenario);
    scenario.end();
}

// === Committee: settled by votes ===

#[test]
fun committee_catches_forged_result() {
    let (mut scenario, drawn) = challenged_with_committee(forged_balls());
    assert_eq!(drawn.length(), 3);
    vote(&mut scenario, drawn[0], honest_balls());
    vote(&mut scenario, drawn[1], honest_balls());

    assert_settled_honestly(&mut scenario);
    // Challenger: own bond + half the operator's. Voters split the other half.
    assert_received(&mut scenario, CHALLENGER, CHALLENGER_BOND + OPERATOR_BOND / 2);
    assert_received(&mut scenario, drawn[0], OPERATOR_BOND / 4);
    assert_received(&mut scenario, drawn[1], OPERATOR_BOND / 4);
    scenario.end();
}

#[test]
fun committee_upholds_honest_result_against_false_challenge() {
    let (mut scenario, drawn) = challenged_with_committee(honest_balls());
    vote(&mut scenario, drawn[0], honest_balls());
    vote(&mut scenario, drawn[2], honest_balls());

    assert_settled_honestly(&mut scenario);
    assert_received(&mut scenario, OPERATOR, OPERATOR_BOND + CHALLENGER_BOND / 2);
    assert_received(&mut scenario, drawn[0], CHALLENGER_BOND / 4);
    assert_received(&mut scenario, drawn[2], CHALLENGER_BOND / 4);
    scenario.end();
}

#[test]
fun minority_voter_is_slashed_and_majority_shares_its_stake() {
    let (mut scenario, drawn) = challenged_with_committee(forged_balls());
    vote(&mut scenario, drawn[0], honest_balls());
    vote(&mut scenario, drawn[1], forged_balls()); // wrong
    vote(&mut scenario, drawn[2], honest_balls());

    assert_settled_honestly(&mut scenario);
    // The wrong voter gets half its stake back and leaves the pool.
    assert_received(&mut scenario, drawn[1], VERIFIER_STAKE / 2);
    assert!(!pool_members(&mut scenario).contains(&drawn[1]));
    // Majority: half the operator's bond + the slashed half stake, split two ways.
    let share = (OPERATOR_BOND / 2 + VERIFIER_STAKE / 2) / 2;
    assert_received(&mut scenario, drawn[0], share);
    assert_received(&mut scenario, drawn[2], share);
    scenario.end();
}

#[test]
fun committee_never_includes_operator_challenger_or_player() {
    let mut scenario = setup();
    join_all_verifiers(&mut scenario);
    join_pool(&mut scenario, OPERATOR, VERIFIER_STAKE);
    join_pool(&mut scenario, CHALLENGER, VERIFIER_STAKE);
    join_pool(&mut scenario, PLAYER, VERIFIER_STAKE);
    submit(&mut scenario, forged_balls());
    challenge(&mut scenario);

    let drawn = select_committee(&mut scenario);
    let pool = verifiers();
    assert!(drawn.all!(|m| pool.contains(m)));
    scenario.end();
}

#[test]
fun verifiers_leave_with_their_stake_once_settled() {
    let (mut scenario, drawn) = challenged_with_committee(forged_balls());
    vote(&mut scenario, drawn[0], honest_balls());
    vote(&mut scenario, drawn[1], honest_balls());

    // drawn[2] never voted: freed, not slashed, so it can leave with its full stake.
    scenario.next_tx(drawn[2]);
    let mut house = scenario.take_shared<House>();
    let stake = verification::leave_pool(&mut house, scenario.ctx());
    assert_eq!(stake.value(), VERIFIER_STAKE);
    stake.burn_for_testing();
    ts::return_shared(house);
    scenario.end();
}

// === Committee: admin fallback ===

#[test]
fun admin_fallback_slashes_drawn_verifiers_that_did_not_vote() {
    let (mut scenario, drawn) = challenged_with_committee(forged_balls());
    vote(&mut scenario, drawn[0], honest_balls()); // one vote: no quorum
    let before = treasury(&mut scenario);
    resolve(&mut scenario, honest_balls());

    // Bonds as before the committee: the winner takes both.
    assert_received(&mut scenario, CHALLENGER, CHALLENGER_BOND + OPERATOR_BOND);
    // Two drawn verifiers never voted: half their stake goes to the treasury, the rest back.
    assert_received(&mut scenario, drawn[1], VERIFIER_STAKE / 2);
    assert_received(&mut scenario, drawn[2], VERIFIER_STAKE / 2);
    assert_eq!(treasury(&mut scenario), before + BET - HONEST_PAYOUT + VERIFIER_STAKE);
    assert!(pool_members(&mut scenario).contains(&drawn[0]));
    scenario.end();
}

#[test]
fun admin_fallback_works_when_no_committee_could_be_drawn() {
    let mut scenario = setup(); // empty pool
    submit(&mut scenario, forged_balls());
    challenge(&mut scenario);
    resolve(&mut scenario, honest_balls());

    assert_settled_honestly(&mut scenario);
    assert_received(&mut scenario, CHALLENGER, CHALLENGER_BOND + OPERATOR_BOND);
    scenario.end();
}

// === Committee: invalid calls ===

#[test, expected_failure(abort_code = committee::EVotingOpen)]
fun admin_fallback_before_vote_deadline_aborts() {
    let (mut scenario, drawn) = challenged_with_committee(forged_balls());
    vote(&mut scenario, drawn[0], honest_balls());
    resolve_now(&mut scenario, honest_balls());
    scenario.end();
}

#[test, expected_failure(abort_code = committee::ENotInCommittee)]
fun vote_by_verifier_not_drawn_aborts() {
    let (mut scenario, drawn) = challenged_with_committee(forged_balls());
    let pool = verifiers();
    let outsider = pool[pool.find_index!(|v| !drawn.contains(v)).destroy_some()];
    vote(&mut scenario, outsider, honest_balls());
    scenario.end();
}

#[test, expected_failure(abort_code = committee::EAlreadyVoted)]
fun voting_twice_aborts() {
    let (mut scenario, drawn) = challenged_with_committee(forged_balls());
    vote(&mut scenario, drawn[0], honest_balls());
    vote(&mut scenario, drawn[0], honest_balls());
    scenario.end();
}

#[test, expected_failure(abort_code = committee::EVotingClosed)]
fun vote_after_deadline_aborts() {
    let (mut scenario, drawn) = challenged_with_committee(forged_balls());
    test_helpers::advance_clock(&mut scenario, VOTE_WINDOW_MS);
    vote(&mut scenario, drawn[0], honest_balls());
    scenario.end();
}

#[test, expected_failure(abort_code = scoring::EInvalidBalls)]
fun vote_with_invalid_balls_aborts() {
    let (mut scenario, drawn) = challenged_with_committee(forged_balls());
    vote(&mut scenario, drawn[0], x"030000000000640000000000006503020100000066070000ffffffff");
    scenario.end();
}

#[test, expected_failure(abort_code = committee::ECommitteeAlreadyDrawn)]
fun drawing_the_committee_twice_aborts() {
    let (mut scenario, _) = challenged_with_committee(forged_balls());
    select_committee(&mut scenario);
    scenario.end();
}

#[test, expected_failure(abort_code = committee::ENotEnoughVerifiers)]
fun drawing_from_a_too_small_pool_aborts() {
    let mut scenario = setup();
    join_pool(&mut scenario, verifiers()[0], VERIFIER_STAKE);
    join_pool(&mut scenario, verifiers()[1], VERIFIER_STAKE);
    submit(&mut scenario, forged_balls());
    challenge(&mut scenario);
    select_committee(&mut scenario);
    scenario.end();
}

#[test, expected_failure(abort_code = verification::ENoDispute)]
fun drawing_a_committee_without_challenge_aborts() {
    let mut scenario = setup();
    join_all_verifiers(&mut scenario);
    submit(&mut scenario, forged_balls());
    select_committee(&mut scenario);
    scenario.end();
}

#[test, expected_failure(abort_code = committee::EOpenDuties)]
fun leaving_the_pool_while_drawn_aborts() {
    let (mut scenario, drawn) = challenged_with_committee(forged_balls());
    scenario.next_tx(drawn[0]);
    let mut house = scenario.take_shared<House>();
    verification::leave_pool(&mut house, scenario.ctx()).burn_for_testing();
    ts::return_shared(house);
    scenario.end();
}

#[test, expected_failure(abort_code = committee::EWrongStake)]
fun joining_with_the_wrong_stake_aborts() {
    let mut scenario = setup();
    join_pool(&mut scenario, verifiers()[0], VERIFIER_STAKE - 1);
    scenario.end();
}

#[test, expected_failure(abort_code = committee::EAlreadyMember)]
fun joining_twice_aborts() {
    let mut scenario = setup();
    join_pool(&mut scenario, verifiers()[0], VERIFIER_STAKE);
    join_pool(&mut scenario, verifiers()[0], VERIFIER_STAKE);
    scenario.end();
}
