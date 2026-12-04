/// Committee module: the staked verifier pool and the vote on a challenged round
/// (docs/CONTRACTS.md §11).
///
///   join / leave the pool (exact stake) → challenge opens a `Dispute` → draw 3 verifiers at random
///   → each votes the outcomes it computed → 2 matching votes decide → (separate tx) `settle` pays and slashes
///
/// Only the tally and the pool live here. `verification` owns the entry points, the bonds and the
/// verdict; it keeps the `Pool` inside its `House` and the `Dispute` on the `Round`.
module pachinko::committee;

use sui::balance::Balance;
use sui::coin;
use sui::event;
use sui::random::RandomGenerator;
use sui::sui::SUI;
use sui::table::{Self, Table};

// === Errors ===

const EWrongStake: u64 = 0;
const EAlreadyMember: u64 = 1;
const ENotMember: u64 = 2;
const EOpenDuties: u64 = 3;
const ENotEnoughVerifiers: u64 = 4;
const ECommitteeAlreadyDrawn: u64 = 5;
const ENotInCommittee: u64 = 6;
const EAlreadyVoted: u64 = 7;
const EVotingClosed: u64 = 8;
const EVotingOpen: u64 = 9;
const EAlreadyDecided: u64 = 10;

// === Constants ===

/// Verifiers drawn per dispute.
const COMMITTEE_SIZE: u64 = 3;
/// Matching votes that decide a dispute.
const QUORUM: u64 = 2;
/// Each slash takes 1/10 of the pool's stake, so a verifier is out after 10.
const SLASHES_PER_STAKE: u64 = 10;

// === Objects ===

/// The staked verifiers. `members` is the list the draw indexes into; `verifiers` holds each stake.
public struct Pool has store {
    stake: u64,
    members: vector<address>,
    verifiers: Table<address, Verifier>,
}

public struct Verifier has store {
    stake: Balance<SUI>,
    /// Disputes this verifier is drawn for that are not settled yet; it cannot leave while > 0.
    open_duties: u64,
}

/// The vote on one challenged round. Votes are accepted while `now < deadline_ms`.
public struct Dispute has store {
    deadline_ms: u64,
    /// Never drawn: the operator, the challenger and the player.
    excluded: vector<address>,
    /// Empty until `draw` runs.
    committee: vector<address>,
    votes: vector<Vote>,
}

public struct Vote has copy, drop, store {
    voter: address,
    result_hash: vector<u8>,
}

// === Events ===

public struct VerifierJoined has copy, drop { verifier: address, stake: u64 }

public struct VerifierLeft has copy, drop { verifier: address, stake: u64 }

/// `amount` was taken from `verifier`'s stake. It stays in the pool until its stake runs out.
public struct VerifierSlashed has copy, drop { verifier: address, amount: u64 }

// === Pool ===

public(package) fun new_pool(stake: u64, ctx: &mut TxContext): Pool {
    Pool { stake, members: vector[], verifiers: table::new(ctx) }
}

/// Adds `who` with exactly `pool.stake`.
public(package) fun join(pool: &mut Pool, who: address, stake: Balance<SUI>) {
    assert!(stake.value() == pool.stake, EWrongStake);
    assert!(!pool.verifiers.contains(who), EAlreadyMember);
    event::emit(VerifierJoined { verifier: who, stake: stake.value() });
    pool.members.push_back(who);
    pool.verifiers.add(who, Verifier { stake, open_duties: 0 });
}

/// Removes `who` and returns its stake. Aborts while it is drawn for an unsettled dispute.
public(package) fun leave(pool: &mut Pool, who: address): Balance<SUI> {
    assert!(pool.verifiers.contains(who), ENotMember);
    assert!(pool.verifiers[who].open_duties == 0, EOpenDuties);
    let stake = remove(pool, who);
    event::emit(VerifierLeft { verifier: who, stake: stake.value() });
    stake
}

/// Addresses in the pool.
public fun members(pool: &Pool): &vector<address> { &pool.members }

// === Dispute ===

public(package) fun new_dispute(deadline_ms: u64, excluded: vector<address>): Dispute {
    Dispute { deadline_ms, excluded, committee: vector[], votes: vector[] }
}

/// Draws `COMMITTEE_SIZE` distinct verifiers from the pool, never the excluded parties, and
/// returns them. Call only from a non-public `entry` function that owns the `RandomGenerator`,
/// in a transaction after the challenge.
public(package) fun draw(
    dispute: &mut Dispute,
    pool: &mut Pool,
    rng: &mut RandomGenerator,
    now_ms: u64,
): vector<address> {
    assert!(dispute.committee.is_empty(), ECommitteeAlreadyDrawn);
    assert!(now_ms < dispute.deadline_ms, EVotingClosed);
    let mut eligible = pool.members.filter!(|m| !dispute.excluded.contains(m));
    let count = eligible.length();
    assert!(count >= COMMITTEE_SIZE, ENotEnoughVerifiers);

    // Partial Fisher–Yates shuffle: the first COMMITTEE_SIZE slots end up a uniform sample.
    COMMITTEE_SIZE.do!(|i| eligible.swap(i, rng.generate_u64_in_range(i, count - 1)));
    let committee = vector::tabulate!(COMMITTEE_SIZE, |i| eligible[i]);
    committee.do_ref!(|m| {
        let verifier = &mut pool.verifiers[*m];
        verifier.open_duties = verifier.open_duties + 1;
    });
    dispute.committee = committee;
    committee
}

/// Records `voter`'s result hash (the caller checked and hashed the outcomes). Closed once `QUORUM`
/// votes agree: a later vote could only copy them for a share of the reward.
public(package) fun record_vote(dispute: &mut Dispute, voter: address, result_hash: vector<u8>, now_ms: u64) {
    assert!(now_ms < dispute.deadline_ms, EVotingClosed);
    assert!(dispute.committee.contains(&voter), ENotInCommittee);
    assert!(!dispute.votes.any!(|v| v.voter == voter), EAlreadyVoted);
    assert!(!dispute.is_decided(), EAlreadyDecided);
    dispute.votes.push_back(Vote { voter, result_hash });
}

/// Aborts unless the vote ended without a decision. A decided dispute waits for its settlement, and
/// the admin must not be able to replace the committee's verdict in the meantime.
public(package) fun assert_fallback_allowed(dispute: &Dispute, now_ms: u64) {
    assert!(now_ms >= dispute.deadline_ms, EVotingOpen);
    assert!(!dispute.is_decided(), EAlreadyDecided);
}

/// Pays and slashes the drawn verifiers once the dispute has a verdict (`correct_hash`), and frees
/// the others. Returns what nobody receives (slashed stake after a fallback, rounding dust), for
/// the treasury.
///
///   by the committee: voters with the correct hash split `reward` plus the stake slashed from
///                     voters with another hash; a drawn verifier that had not voted yet is freed
///   by the fallback:  voters with another hash and drawn verifiers that never voted are slashed;
///                     `reward` is empty and the slashed stake goes to the treasury
public(package) fun settle(
    dispute: Dispute,
    pool: &mut Pool,
    correct_hash: &vector<u8>,
    by_committee: bool,
    mut reward: Balance<SUI>,
    ctx: &mut TxContext,
): Balance<SUI> {
    let Dispute { deadline_ms: _, excluded: _, committee, votes } = dispute;
    let mut correct_voters = vector[];
    committee.do!(|member| {
        let vote = votes.find_index!(|v| v.voter == member);
        let voted = vote.is_some();
        let voted_correctly = voted && &votes[vote.destroy_some()].result_hash == correct_hash;
        if (voted_correctly) correct_voters.push_back(member);
        // A verifier whose stake ran out in another dispute has left the pool: nothing to slash or free.
        if (pool.verifiers.contains(member)) {
            // Slashed: a wrong vote, or (after a failed committee) no vote at all.
            let slashed = (voted && !voted_correctly) || (!voted && !by_committee);
            if (slashed) {
                reward.join(slash(pool, member));
            } else {
                release(pool, member);
            }
        }
    });

    // A committee verdict always has QUORUM correct voters to share with.
    if (by_committee) {
        let share = reward.value() / correct_voters.length();
        correct_voters.do!(|voter| {
            transfer::public_transfer(coin::from_balance(reward.split(share), ctx), voter);
        });
    };
    reward
}

// === Helpers ===

/// Takes one slash from `who`'s stake and ends its duty. It stays in the pool unless nothing is left
/// to take. Returns what was taken.
fun slash(pool: &mut Pool, who: address): Balance<SUI> {
    let full_slash = pool.stake.div_ceil(SLASHES_PER_STAKE);
    let stake = &mut pool.verifiers[who].stake;
    let amount = full_slash.min(stake.value());
    let slashed = stake.split(amount);
    let out_of_stake = stake.value() == 0;
    event::emit(VerifierSlashed { verifier: who, amount });
    if (out_of_stake) remove(pool, who).destroy_zero() else release(pool, who);
    slashed
}

/// Ends one duty of `who`. Never below 0: a verifier that ran out of stake and rejoined starts again at 0.
fun release(pool: &mut Pool, who: address) {
    let verifier = &mut pool.verifiers[who];
    if (verifier.open_duties > 0) verifier.open_duties = verifier.open_duties - 1;
}

fun remove(pool: &mut Pool, who: address): Balance<SUI> {
    let Verifier { stake, open_duties: _ } = pool.verifiers.remove(who);
    let (_, index) = pool.members.index_of(&who);
    pool.members.swap_remove(index);
    stake
}

// === Reads ===

/// Drawn verifiers (empty until drawn).
public fun committee(dispute: &Dispute): &vector<address> { &dispute.committee }

public fun deadline_ms(dispute: &Dispute): u64 { dispute.deadline_ms }

/// `QUORUM` votes share `result_hash`.
public fun has_quorum(dispute: &Dispute, result_hash: &vector<u8>): bool {
    dispute.votes.count!(|v| &v.result_hash == result_hash) >= QUORUM
}

/// `QUORUM` votes agree on some result.
public fun is_decided(dispute: &Dispute): bool {
    dispute.votes.any!(|v| dispute.has_quorum(&v.result_hash))
}
