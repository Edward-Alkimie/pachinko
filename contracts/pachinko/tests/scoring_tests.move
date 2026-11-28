/// Lantern Falls scoring in Move must equal the TypeScript `createScorer` / `scoreRound`
/// (physics/src/v2/score.ts). Expected totals were computed by the TypeScript scorer with the
/// Godot pay values (`payRulesFor(LANTERN_FALLS_CONFIG)`); the golden round is the physics v2
/// golden fixture (seed 00..1f, round 1).
#[test_only]
module pachinko::scoring_tests;

use pachinko::scoring::{Self, PayRules};
use pachinko::test_helpers;
use std::unit_test::assert_eq;

const POCKETS: u64 = 7;

fun rules(): PayRules { test_helpers::lantern_rules() }

/// Total bps of `bytes` (`balls` records) under the Godot rules.
fun total(bytes: vector<u8>, balls: u64): u128 {
    scoring::total_bps(&rules(), &scoring::parse_balls(&bytes, balls, POCKETS))
}

#[test]
fun golden_round_scores_as_in_typescript() {
    // runRoundV2(seed 00..1f, round 1): 95 landed, 2 storms, 17 patterns.
    let balls = x"ff0502ffffffff04060200000a7305050200000b0c06060200000b0905050200000abe02050200000a2e05050200000a9303060200000a2805060200000b4105060200000afd05060200000b5405050200000b9f060a03000018cd01070300001825050502000014240605020000127a050602000014ba03090300001a4e030a0300001a1101050200001290040502000014e901060200001484060602000013c705060200001b7703050200001b4406050200001c0dff0502ffffffff04060200001dad06050200001e5d01060200001de105060200001df10406020000220301050200002345050602000023ff0405020000218b0606020000240c020903000029e6020502000024c1ff0a03ffffffff03050200002618030602000026d70506020000283504060200002af4ff0c03ffffffff060803000032a80108030000310601050200002ed705060200002cab00060200002d810605020000301c010703000031d701070300003497050602000033760506020000334d010703000039130405020000387503080300003a7d05080300003b6c0505020000375e05060200003e0b05060200003b7403050200003f8906060200003e2801050200003cb403060200003cbb05060200003ecd05060200004223030502000040c20005020000426801060200004703050602000044b40506020000445401080300004a850506020000454f0405020000486403080300004dc301060200004774040502000048db050502000049c504050200004b0506050200004b3804080300004eb504060200004e4401080300005408040602000050b906060200005163040602000053290506020000520402080300005608010502000053f205080300005828050a0300005ab4ff0a03ffffffff030602000057fa06080300005bd10306020000591702060200005bef05060200005b3505060200005d9605060200005c70";
    assert_eq!(total(balls, 100), 5880000);
}

#[test]
fun calm() {
    // Calm skies: only HOARD pays (6×); a lost ball is skipped.
    assert_eq!(total(x"00000000000064010000000000650300000000006605000000000067ff0000ffffffff06000000000069", 6), 60000);
}

#[test]
fun blessed_bonus() {
    // Blessed HOARD pays ×2; bonus points pay only when the base win is > 0.
    assert_eq!(total(x"030501000000640009000000006503020200000066", 3), 215000);
}

#[test]
fun storm_twin_mirror() {
    // 4 HOARD landings start the storm; then Twin Dragons (1, 1) and Mirror (2, 4).
    assert_eq!(total(x"0300000000006403000000000065030000000000660300000000006701000000000068010000000000690200000000006a0400000000006b", 8), 600000);
}

#[test]
fun storm_stair_wings() {
    // Staircase (1, 2, 3) and Wings (both ends lit, paid once).
    assert_eq!(total(x"0300000000006403000000000065030000000000660300000000006701000000000068020000000000690300000000006a0000000000006b0600000000006c", 9), 830000);
}

#[test]
fun storm_jackpot() {
    // Three HOARD in a row in a storm: the fixed jackpot (and no other pattern).
    assert_eq!(total(x"0300000000006403000000000065030000000000660300000000006703000000000068030000000000690300000000006a0300000000006b", 8), 5740000);
}

#[test]
fun storm_fullmoon_end() {
    // Full Moon (every pocket lit); the storm ends after 20 landings and calm pays again.
    assert_eq!(total(x"0300000000006403000000000065030000000000660300000000006700000000000068010000000000690200000000006a0300000000006b0400000000006c0500000000006d0600000000006e0000000000006f000000000000700000000000007100000000000072000000000000730000000000007400000000000075000000000000760000000000007700000000000078000000000000790000000000007a0000000000007b0200000000007c0300000000007d0500000000007e", 27), 3230000);
}

#[test]
fun order_by_tick() {
    // Balls are scored in landing order (tick, then ball id), not ball-id order.
    assert_eq!(total(x"030000000001f4000000000000650600000000006603000000000032", 4), 120000);
}

#[test]
fun landing_order_sorts_by_tick_then_ball_id() {
    let balls = scoring::parse_balls(&x"030000000001f4000000000000650600000000006603000000000032ff0000ffffffff", 5, POCKETS);
    assert_eq!(scoring::landing_order(&balls), vector[3, 1, 2, 0]);
}

#[test, expected_failure(abort_code = scoring::EInvalidBalls)]
fun unknown_pocket_aborts() {
    let _ = scoring::parse_balls(&x"07000000000064", 1, POCKETS);
}

#[test, expected_failure(abort_code = scoring::EInvalidBalls)]
fun lost_ball_with_a_landing_tick_aborts() {
    let _ = scoring::parse_balls(&x"ff000000000064", 1, POCKETS);
}

#[test, expected_failure(abort_code = scoring::EInvalidBalls)]
fun landed_ball_without_a_tick_aborts() {
    let _ = scoring::parse_balls(&x"030000ffffffff", 1, POCKETS);
}

#[test, expected_failure(abort_code = scoring::EInvalidBalls)]
fun unknown_flag_aborts() {
    let _ = scoring::parse_balls(&x"03000400000064", 1, POCKETS);
}

#[test, expected_failure(abort_code = scoring::EInvalidBalls)]
fun wrong_byte_count_aborts() {
    let _ = scoring::parse_balls(&x"030000000000", 1, POCKETS);
}

#[test, expected_failure(abort_code = scoring::EInvalidRules)]
fun hoard_outside_the_pockets_aborts() {
    let _ = scoring::new_rules(7, 4, 20, 60_000, vector[1, 1, 1, 1, 1, 1, 1], 5_000, 1, 1, 1, 1, 1, 1);
}
