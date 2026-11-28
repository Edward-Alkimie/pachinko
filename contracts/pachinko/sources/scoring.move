/// Lantern Falls scoring (physics v2, docs/SPEC.md §8.4): what a round pays, from its per-ball
/// records. Must equal `createScorer` / `scoreRound` in physics/src/v2/score.ts exactly.
///
/// A ball record is 7 bytes, the RESULT-V2 layout (docs/SPEC.md §8.4): pocket (i8, 0xFF = lost),
/// bonus points (u8), flags (u8: 1 blessed, 2 jumped), landed tick (u32 big-endian, 0xFFFFFFFF =
/// never). Balls are scored in landing order (tick, then ball id); lost balls are skipped:
///   1. base: calm → HOARD pays `calm_hoard_bps`, others 0; storm → `storm_pocket_bps[pocket]`
///   2. blessed and HOARD → base × 2
///   3. bonus points × `bonus_point_bps`, only when the base win > 0
///   4. in a storm: patterns (three HOARD in a row = jackpot, which clears the hit list and pays
///      nothing else; else Twin Dragons / Mirror, Staircase, Wings once, Full Moon once)
///   5. calm: each HOARD lights a lantern, `hits_for_storm` lanterns start a storm of
///      `storm_marbles` landings (pattern hits reset); when it ends, the lanterns go out.
/// All wins are basis points of one ball's stake (10 000 = 1×).
module pachinko::scoring;

// === Errors ===

const EInvalidRules: u64 = 0;
const EInvalidBalls: u64 = 1;

// === Constants ===

const BYTES_PER_BALL: u64 = 7;
/// Pocket byte of a lost ball (−1 as i8).
const LOST: u8 = 0xFF;
const NEVER_LANDED: u32 = 0xFFFF_FFFF;
const FLAG_BLESSED: u8 = 1;
/// FLAG_BLESSED | FLAG_JUMPED.
const ALL_FLAGS: u8 = 3;
/// 1000× per value keeps `bet × Σ bps` far inside u128.
const MAX_BPS: u64 = 10_000_000;
/// Pockets fit an i8 and the u128 "lit" mask.
const MAX_POCKETS: u64 = 127;
/// Ball ids fit the low 32 bits of a sort key.
const MAX_BALLS: u64 = 0xFFFF_FFFF;

// === Types ===

/// The House's pay table and storm settings.
public struct PayRules has copy, drop, store {
    hoard_pocket: u8,
    hits_for_storm: u64,
    storm_marbles: u64,
    calm_hoard_bps: u64,
    /// One value per pocket; its length is the number of pockets.
    storm_pocket_bps: vector<u64>,
    bonus_point_bps: u64,
    twin_dragons_bps: u64,
    mirror_bps: u64,
    wings_bps: u64,
    staircase_bps: u64,
    full_moon_bps: u64,
    jackpot_bps: u64,
}

/// One ball's record.
public struct Ball has copy, drop, store {
    pocket: u8,
    bonus: u8,
    flags: u8,
    landed_tick: u32,
}

/// The current storm's pattern bookkeeping.
public struct StormHits has drop {
    hits: vector<u8>,
    /// Bit `p` set = pocket `p` was hit this storm.
    lit: u128,
    wings_paid: bool,
    moon_paid: bool,
}

// === Rules ===

/// Checks and builds a pay table (called in the transaction that creates the House).
public fun new_rules(
    hoard_pocket: u8,
    hits_for_storm: u64,
    storm_marbles: u64,
    calm_hoard_bps: u64,
    storm_pocket_bps: vector<u64>,
    bonus_point_bps: u64,
    twin_dragons_bps: u64,
    mirror_bps: u64,
    wings_bps: u64,
    staircase_bps: u64,
    full_moon_bps: u64,
    jackpot_bps: u64,
): PayRules {
    let pockets = storm_pocket_bps.length();
    assert!(pockets >= 2 && pockets <= MAX_POCKETS, EInvalidRules);
    assert!((hoard_pocket as u64) < pockets, EInvalidRules);
    assert!(hits_for_storm > 0 && storm_marbles > 0, EInvalidRules);
    assert!(storm_pocket_bps.all!(|b| *b <= MAX_BPS), EInvalidRules);
    let values = vector[
        calm_hoard_bps, bonus_point_bps, twin_dragons_bps, mirror_bps, wings_bps, staircase_bps, full_moon_bps, jackpot_bps,
    ];
    assert!(values.all!(|b| *b <= MAX_BPS), EInvalidRules);
    PayRules {
        hoard_pocket,
        hits_for_storm,
        storm_marbles,
        calm_hoard_bps,
        storm_pocket_bps,
        bonus_point_bps,
        twin_dragons_bps,
        mirror_bps,
        wings_bps,
        staircase_bps,
        full_moon_bps,
        jackpot_bps,
    }
}

public fun pockets(rules: &PayRules): u64 { rules.storm_pocket_bps.length() }

// === Ball records ===

/// Bytes per ball record.
public fun bytes_per_ball(): u64 { BYTES_PER_BALL }

/// Parses `ball_count` records from `bytes`, checking every field: a pocket below `pockets` with
/// a landing tick, or lost (0xFF) with none; flags within blessed | jumped.
public fun parse_balls(bytes: &vector<u8>, ball_count: u64, pockets: u64): vector<Ball> {
    assert!(ball_count <= MAX_BALLS && bytes.length() == ball_count * BYTES_PER_BALL, EInvalidBalls);
    let mut balls = vector[];
    let mut i = 0;
    while (i < ball_count) {
        let at = i * BYTES_PER_BALL;
        let pocket = bytes[at];
        let flags = bytes[at + 2];
        let landed_tick =
            ((bytes[at + 3] as u32) << 24) | ((bytes[at + 4] as u32) << 16) | ((bytes[at + 5] as u32) << 8) | (bytes[at + 6] as u32);
        assert!(flags <= ALL_FLAGS, EInvalidBalls);
        if (pocket == LOST) assert!(landed_tick == NEVER_LANDED, EInvalidBalls)
        else assert!((pocket as u64) < pockets && landed_tick != NEVER_LANDED, EInvalidBalls);
        balls.push_back(Ball { pocket, bonus: bytes[at + 1], flags, landed_tick });
        i = i + 1;
    };
    balls
}

/// Ids of the landed balls in landing order: by tick, then ball id (as the physics lands them).
public fun landing_order(balls: &vector<Ball>): vector<u64> {
    let mut keys = vector[];
    let mut id = 0;
    while (id < balls.length()) {
        let b = &balls[id];
        if (b.pocket != LOST) keys.push_back(((b.landed_tick as u64) << 32) | id);
        id = id + 1;
    };
    // Insertion sort: landings arrive nearly in id order, so this is close to linear.
    let mut i = 1;
    while (i < keys.length()) {
        let mut j = i;
        while (j > 0 && keys[j - 1] > keys[j]) {
            keys.swap(j - 1, j);
            j = j - 1;
        };
        i = i + 1;
    };
    keys.map!(|k| k & 0xFFFF_FFFF)
}

// === Scoring ===

/// Sum of every landed ball's win (base + bonus + patterns), in basis points of one ball's stake.
public fun total_bps(rules: &PayRules, balls: &vector<Ball>): u128 {
    let pockets = rules.pockets();
    let hoard = rules.hoard_pocket;
    let mut lanterns = 0;
    let mut storm = false;
    let mut storm_left = 0;
    let mut hits = fresh_hits();
    let mut total: u128 = 0;

    let order = landing_order(balls);
    let mut k = 0;
    while (k < order.length()) {
        let b = &balls[order[k]];
        let pocket = b.pocket;
        let in_storm = storm;
        let mut base = if (in_storm) rules.storm_pocket_bps[pocket as u64]
        else if (pocket == hoard) rules.calm_hoard_bps
        else 0;
        if (pocket == hoard && (b.flags & FLAG_BLESSED) != 0) base = base * 2;
        let bonus = if (base > 0) (b.bonus as u64) * rules.bonus_point_bps else 0;
        let pattern = if (in_storm) storm_patterns(&mut hits, pocket, rules, pockets) else 0;

        // Lanterns and the storm countdown (physics `afterLanding`).
        if (storm) {
            storm_left = storm_left - 1;
            if (storm_left == 0) {
                storm = false;
                lanterns = 0;
            }
        } else if (pocket == hoard) {
            lanterns = lanterns + 1;
            if (lanterns >= rules.hits_for_storm) {
                storm = true;
                storm_left = rules.storm_marbles;
                hits = fresh_hits();
            }
        };
        total = total + (base as u128) + (bonus as u128) + (pattern as u128);
        k = k + 1;
    };
    total
}

fun fresh_hits(): StormHits { StormHits { hits: vector[], lit: 0, wings_paid: false, moon_paid: false } }

/// Patterns this storm landing completes (main.gd `storm_pocket`), in bps.
fun storm_patterns(h: &mut StormHits, pocket: u8, rules: &PayRules, pockets: u64): u64 {
    h.hits.push_back(pocket);
    h.lit = h.lit | (1u128 << pocket);
    let n = h.hits.length();
    let hoard = rules.hoard_pocket;
    if (n >= 3 && h.hits[n - 1] == hoard && h.hits[n - 2] == hoard && h.hits[n - 3] == hoard) {
        h.hits = vector[];
        return rules.jackpot_bps
    };
    let mut bps = 0;
    if (n >= 2) {
        let (before, last) = (h.hits[n - 2] as u64, h.hits[n - 1] as u64);
        if (before == last) bps = bps + rules.twin_dragons_bps
        else if (before + last == pockets - 1) bps = bps + rules.mirror_bps;
    };
    if (n >= 3) {
        let (a, m, last) = (h.hits[n - 3] as u64, h.hits[n - 2] as u64, h.hits[n - 1] as u64);
        if ((m == a + 1 && last == m + 1) || (a == m + 1 && m == last + 1)) bps = bps + rules.staircase_bps;
    };
    let last_bit = 1u128 << ((pockets - 1) as u8);
    if (!h.wings_paid && (h.lit & 1) != 0 && (h.lit & last_bit) != 0) {
        h.wings_paid = true;
        bps = bps + rules.wings_bps;
    };
    if (!h.moon_paid && h.lit == (last_bit << 1) - 1) {
        h.moon_paid = true;
        bps = bps + rules.full_moon_bps;
    };
    bps
}
