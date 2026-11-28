import { fromHex } from '@mysten/sui/utils'
import { describe, expect, it } from 'vitest'
import { RoundStatus, parseDispute, parseRound, parseSubmission } from '../src/objects'

// Real BCS bytes read from testnet. The Round: round 1 of the 2026-11-21 deployment (package 0xfee9…e202),
// seeded, with its submit deadline, followed by the two fields the H1 fix added (created_ms, take_window_ms:
// written here until the redeploy gives real bytes). They pin our layouts to what Move actually stores.
const ROUND_BCS = [
  '188afd7176dde1185a6f5bd537c5e0ecafdf63b0909a7ff7266ef4b2019369640100000000000000758488b191a77182',
  '3ea215efe10e44d7f8112524e994f3fcf686afdce89106630f70616368696e6b6f2d76302e312e3020ee539a4b641185',
  'fad98ba6aee595191cec39d81cba6252278db43978b653da60809698000000000001c0d4010000000000e03283ffa1010000',
  '205e81ffa1010000', // created_ms = 1 795 288 030 752
  'c0d4010000000000', // take_window_ms = 120 000
].join('')
// The Submission of the first Lantern Falls round on testnet (2026-11-28, package 0xb067…f48e, round 1):
// 100 ball records (7 bytes each), honest and finalized.
const SUBMISSION_BCS = [
  '900067e4daf75ea47562b38adc2c4b10a3ccb629858c5c2cc84deac7fa9659b5dceb01ccbda575e0678fc858fd73e117',
  'e31cf52f994036ee20bfed6273311e05bc0506060200000ab6060502000008ef05050200000b1206050200000ae00306',
  '0200000a91040502000009d403070300000cb204060200000ccd04050200000d3305060200000db305060200000ae305',
  '060200000ed303080300001345020602000013ae02070300001736060502000012c60506020000145802060200001380',
  '050502000013b2ff0502ffffffff050602000016890306020000168fff0b03ffffffff050502000017ef05050200001c',
  'aa04050200001bdc01050200001d9705050200001c4006070300001fe604050200001d4205050200001fdd0305020000',
  '20af05050200001f21030602000020b40305020000250a030703000028f904070300002970050502000025f803050200',
  '0025a003050200002682ff0b03ffffffff01080300002eb1050602000029d005050200002ac605060200002927050502',
  '0000297705050200002e1404060200002fa3040602000030eb06060200002f6a060502000031f3050602000032560606',
  '020000339803060200003277030602000032d30406020000336a050a0300003e3f05080300003b620305020000386804',
  '0602000039f205050200003a5e05060200003ab105060200003bab05060200003b19ff0a03ffffffff05050200003cb3',
  '05060200003de105080300003fd1050803000045b70506020000437d0506020000455e0506020000432dff0a03ffffff',
  'ff050602000044f8040502000045e5050602000047900405020000462505050200004879040a030000501d0406020000',
  '4a8f04050200004b6b05060200004dc704060200004ecf040703000053c905060200004eb903060200004e0a04050200',
  '004eb105080300005489050502000050fb0306020000529a0606020000563e02060200005470010502000058f7050803',
  '00005b8c030703000059ef060602000058dc03080300005b8e05060200005a9b02060200005a3405050200005b5f2056',
  '0f2a52c5c45c91731e94fe32e54fd2f1aeae63c6547e5a4e9c19d3c33afacae92c8824a2010000000000000000000000',
  '0000000000000000',
].join('')

// The Dispute of round 3 (0xfa71…8577) while it was challenged, before any committee (empty pool).
// The operator, challenger and player were the same test key, so `excluded` repeats it.
const DISPUTE_BCS = [
  'a96f8fffa101000003758488b191a771823ea215efe10e44d7f8112524e994f3fcf686afdce8910663758488b191a77182',
  '3ea215efe10e44d7f8112524e994f3fcf686afdce8910663758488b191a771823ea215efe10e44d7f8112524e994f3fc',
  'f686afdce89106630000',
].join('')

describe('parseRound', () => {
  it('decodes a seeded testnet round with its submit deadline', () => {
    const round = parseRound(fromHex(ROUND_BCS))
    expect(round.objectId).toBe('0x188afd7176dde1185a6f5bd537c5e0ecafdf63b0909a7ff7266ef4b201936964')
    expect(round.roundId).toBe(1n)
    expect(round.player).toBe('0x758488b191a771823ea215efe10e44d7f8112524e994f3fcf686afdce8910663')
    expect(round.configVersion).toBe('pachinko-v0.1.0')
    expect(round.seed && Buffer.from(round.seed).toString('hex')).toBe(
      'ee539a4b641185fad98ba6aee595191cec39d81cba6252278db43978b653da60',
    )
    expect(round.betMist).toBe(10_000_000n)
    expect(round.status).toBe(RoundStatus.Seeded)
    expect(round.submitDeadlineMs).toBe(1_795_288_150_752)
    expect(round.takeDeadlineMs).toBe(1_795_288_030_752 + 120_000)
  })
})

describe('parseSubmission', () => {
  it('decodes the stored result of that round', () => {
    const submission = parseSubmission(fromHex(SUBMISSION_BCS))
    expect(submission.balls).toHaveLength(100)
    expect(submission.balls[0]).toEqual({ pocket: 6, bonus: 6, flags: 2, landedTick: 2742 })
    const tally = [0, 1, 2, 3, 4, 5, 6].map((p) => submission.balls.filter((b) => b.pocket === p).length)
    expect(tally).toEqual([0, 3, 5, 17, 18, 42, 10]) // + 5 lost
    expect(Buffer.from(submission.resultHash).toString('hex')).toBe(
      '560f2a52c5c45c91731e94fe32e54fd2f1aeae63c6547e5a4e9c19d3c33afaca', // = hashRoundResultV2 of the replay
    )
    expect(submission.operator).toBe('0xdceb01ccbda575e0678fc858fd73e117e31cf52f994036ee20bfed6273311e05')
    expect(submission.challenger).toBeNull()
    expect(submission.deadlineMs).toBeGreaterThan(0)
  })
})

describe('parseDispute', () => {
  it('decodes an open testnet dispute before its committee is drawn', () => {
    const dispute = parseDispute(fromHex(DISPUTE_BCS))
    expect(dispute.deadlineMs).toBe(1_795_288_952_745)
    expect(dispute.committee).toEqual([])
    expect(dispute.votes).toEqual([])
  })
})
