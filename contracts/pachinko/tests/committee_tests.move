/// Pool bookkeeping across disputes that share verifiers (the tally itself is covered end to end
/// in verification_tests).
#[test_only]
module pachinko::committee_tests;

use pachinko::committee::{Self, Dispute, Pool};
use std::unit_test::{assert_eq, destroy};
use sui::balance;
use sui::random;
use sui::sui::SUI;
use sui::test_scenario::{Self as ts, Scenario};

const STAKE: u64 = 1_000;
const SLASH: u64 = STAKE / 10;
const DEADLINE_MS: u64 = 100;
/// Votes against the other two.
const CHEATER: address = @0x53;

fun verifiers(): vector<address> { vector[@0x51, @0x52, CHEATER] }

fun full_pool(scenario: &mut Scenario): Pool {
    let mut pool = committee::new_pool(STAKE, scenario.ctx());
    verifiers().do!(|v| pool.join(v, balance::create_for_testing<SUI>(STAKE)));
    pool
}

fun in_pool(pool: &Pool, who: address): bool { pool.members().contains(&who) }

/// A dispute that drew the pool's three verifiers.
fun drawn_dispute(pool: &mut Pool): Dispute {
    let mut dispute = committee::new_dispute(DEADLINE_MS, vector[]);
    dispute.draw(pool, &mut random::new_generator_for_testing(), 0);
    dispute
}

/// The two honest verifiers decide `dispute`; the cheater votes against them first if `cheat`.
fun decide(mut dispute: Dispute, pool: &mut Pool, cheat: bool, scenario: &mut Scenario) {
    let right = b"right";
    if (cheat) dispute.record_vote(CHEATER, b"wrong", 0);
    dispute.record_vote(@0x51, right, 0);
    assert!(!dispute.is_decided());
    dispute.record_vote(@0x52, right, 0);
    assert!(dispute.is_decided());
    dispute.settle(pool, &right, true, balance::zero(), scenario.ctx()).destroy_for_testing();
}

#[test]
fun slashed_verifier_stays_in_the_pool_and_can_leave_with_the_rest() {
    let mut scenario = ts::begin(@0xAD);
    let mut pool = full_pool(&mut scenario);
    2u64.do!(|_| {
        let dispute = drawn_dispute(&mut pool);
        decide(dispute, &mut pool, true, &mut scenario);
        assert!(in_pool(&pool, CHEATER));
    });
    assert_eq!(pool.leave(CHEATER).destroy_for_testing(), STAKE - 2 * SLASH);
    destroy(pool);
    scenario.end();
}

#[test]
fun disputes_settle_after_a_shared_verifier_ran_out_of_stake_elsewhere() {
    let mut scenario = ts::begin(@0xAD);
    let mut pool = full_pool(&mut scenario);
    // One slash short of running out.
    9u64.do!(|_| {
        let dispute = drawn_dispute(&mut pool);
        decide(dispute, &mut pool, true, &mut scenario);
    });
    assert!(in_pool(&pool, CHEATER));

    // A pool of exactly 3: all three disputes draw the same three verifiers.
    let first = drawn_dispute(&mut pool);
    let second = drawn_dispute(&mut pool);
    let third = drawn_dispute(&mut pool);

    // First: the cheater's last slash takes it out of the pool.
    decide(first, &mut pool, true, &mut scenario);
    assert!(!in_pool(&pool, CHEATER));

    // Second: settles although the cheater, still listed (and voting wrong), is no longer in the pool.
    decide(second, &mut pool, true, &mut scenario);

    // Third: the cheater has rejoined with no duties; freeing it from this old dispute must not underflow.
    pool.join(CHEATER, balance::create_for_testing<SUI>(STAKE));
    decide(third, &mut pool, false, &mut scenario);

    // Everyone is free to leave with their stake.
    verifiers().do!(|v| assert_eq!(pool.leave(v).destroy_for_testing(), STAKE));
    destroy(pool);
    scenario.end();
}
