/// Shared setup for the package's tests.
#[test_only]
module pachinko::test_helpers;

use pachinko::round::{Self, AdminCap, Game, Round};
use pachinko::scoring::{Self, PayRules};
use pachinko::verification::{Self, House, OperatorCap};
use sui::clock::Clock;
use sui::coin;
use sui::random::Random;
use sui::sui::SUI;
use sui::test_scenario::{Self as ts, Scenario};

const ADMIN: address = @0xAD;

/// Address that publishes the package and holds the `AdminCap`.
public fun admin(): address { ADMIN }

/// The Godot pay values (`payRulesFor(LANTERN_FALLS_CONFIG)` in physics): HOARD is pocket 3,
/// 4 lanterns start a storm of 20 landings, calm HOARD 6×, storm pockets 2/3/5/10/5/3/2×, bonus
/// point 0.5×, Twin Dragons 10×, Mirror 10×, Wings 12×, Staircase 15×, Full Moon 20×, jackpot 500×.
public fun lantern_rules(): PayRules {
    scoring::new_rules(
        3, 4, 20, 60_000,
        vector[20_000, 30_000, 50_000, 100_000, 50_000, 30_000, 20_000],
        5_000, 100_000, 100_000, 120_000, 150_000, 200_000, 5_000_000,
    )
}

/// Scenario with `Clock`, a ready `Random`, and the package initialised by `admin()`.
public fun begin(): Scenario {
    let mut scenario = ts::begin(ADMIN);
    scenario.create_system_objects();

    scenario.next_tx(@0x0);
    let mut random = scenario.take_shared<Random>();
    random.update_randomness_state_for_testing(
        0,
        x"1f1e1d1c1b1a191817161514131211100f0e0d0c0b0a09080706050403020100",
        scenario.ctx(),
    );
    ts::return_shared(random);

    scenario.next_tx(ADMIN);
    round::init_for_testing(scenario.ctx());
    scenario
}

/// `player` creates a round with a `bet`-MIST stake.
public fun create_round(scenario: &mut Scenario, player: address, bet: u64) {
    scenario.next_tx(player);
    let mut game = scenario.take_shared<Game>();
    let clock = scenario.take_shared<Clock>();
    round::create_round(&mut game, coin::mint_for_testing<SUI>(bet, scenario.ctx()), &clock, scenario.ctx());
    ts::return_shared(clock);
    ts::return_shared(game);
}

/// Gives `operator` an `OperatorCap` and creates a small unfunded House (Godot pay table, 4 balls,
/// operator bond `bond`), for tests that only need to take rounds.
public fun setup_house(scenario: &mut Scenario, operator: address, bond: u64) {
    scenario.next_tx(ADMIN);
    let cap = scenario.take_from_sender<AdminCap>();
    verification::issue_operator_cap(&cap, operator, scenario.ctx());
    verification::create_house(&cap, lantern_rules(), 4, bond, 300, 60_000, 1_000, 120_000, scenario.ctx());
    scenario.return_to_sender(cap);
}

/// `operator` takes the most recently created round for the House, locking a `bond`-MIST bond
/// (this draws the seed).
public fun take_round(scenario: &mut Scenario, operator: address, bond: u64) {
    scenario.next_tx(operator);
    let cap = scenario.take_from_sender<OperatorCap>();
    let mut round = scenario.take_shared<Round>();
    let house = scenario.take_shared<House>();
    let random = scenario.take_shared<Random>();
    let clock = scenario.take_shared<Clock>();
    verification::take_round(&cap, &mut round, &house, coin::mint_for_testing<SUI>(bond, scenario.ctx()), &random, &clock, scenario.ctx());
    ts::return_shared(clock);
    ts::return_shared(random);
    ts::return_shared(house);
    ts::return_shared(round);
    scenario.return_to_sender(cap);
}

/// `caller` sends the refund of a taken round whose submit deadline passed (anyone may).
public fun refund(scenario: &mut Scenario, caller: address) {
    scenario.next_tx(caller);
    let mut round = scenario.take_shared<Round>();
    let clock = scenario.take_shared<Clock>();
    verification::refund_unsubmitted(&mut round, &clock, scenario.ctx());
    ts::return_shared(clock);
    ts::return_shared(round);
}

/// `caller` reclaims the bet of a round no operator took (anyone may; the bet goes to the player).
public fun reclaim(scenario: &mut Scenario, caller: address) {
    scenario.next_tx(caller);
    let mut round = scenario.take_shared<Round>();
    let clock = scenario.take_shared<Clock>();
    round.reclaim_untaken(&clock, scenario.ctx());
    ts::return_shared(clock);
    ts::return_shared(round);
}

/// Moves the shared clock forward by `ms`.
public fun advance_clock(scenario: &mut Scenario, ms: u64) {
    scenario.next_tx(ADMIN);
    let mut clock = scenario.take_shared<Clock>();
    clock.increment_for_testing(ms);
    ts::return_shared(clock);
}
