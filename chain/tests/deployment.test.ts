import { afterEach, describe, expect, it } from 'vitest'
import { parseDeployment, payRulesOf, payRulesSettings, type Deployment } from '../src/deployment'

const ID = (n: number) => `0x${n.toString(16).padStart(64, '0')}`
const SAMPLE: Deployment = {
  network: 'testnet',
  packageId: ID(1),
  gameId: ID(2),
  houseId: ID(3),
  adminCapId: ID(4),
  operatorCapId: ID(5),
  house: {
    rules: {
      hoardPocket: '3',
      hitsForStorm: '4',
      stormMarbles: '20',
      calmHoardBps: '60000',
      stormPocketBps: ['20000', '30000', '50000', '100000', '50000', '30000', '20000'],
      bonusPointBps: '5000',
      twinDragonsBps: '100000',
      mirrorBps: '100000',
      wingsBps: '120000',
      staircaseBps: '150000',
      fullMoonBps: '200000',
      jackpotBps: '5000000',
    },
    ballsPerRound: '100',
    operatorBondMist: '10000000',
    challengerBondMist: '10000000',
    challengeWindowMs: '30000',
    verifierStakeMist: '20000000',
    voteWindowMs: '60000',
  },
}
import { deploymentName, deploymentNames, loadDeployment } from '../src/node'

describe('named deployments', () => {
  const saved = process.env.PACHINKO_DEPLOYMENT
  afterEach(() => {
    process.env.PACHINKO_DEPLOYMENT = saved
  })

  it('loads every committed deployment file, or asks to redeploy one from before the Lantern Falls House', () => {
    expect(deploymentNames()).toContain('kiana')
    for (const name of deploymentNames()) {
      try {
        expect(loadDeployment(name).house.rules.stormPocketBps).toHaveLength(7)
      } catch (e) {
        expect(String(e)).toMatch(/house.rules.*redeploy/)
      }
    }
  })

  it('needs PACHINKO_DEPLOYMENT to be a known-safe name', () => {
    delete process.env.PACHINKO_DEPLOYMENT
    expect(() => deploymentName()).toThrow(/set PACHINKO_DEPLOYMENT/)
    process.env.PACHINKO_DEPLOYMENT = '../secrets'
    expect(() => deploymentName()).toThrow(/lowercase/)
  })

  it('explains how to create a missing deployment', () => {
    expect(() => loadDeployment('nobody')).toThrow(/deploy:testnet/)
  })
})

describe('parseDeployment', () => {
  it('rejects a malformed id or amount, and a House without pay rules', () => {
    const d = parseDeployment(SAMPLE)
    expect(() => parseDeployment({ ...d, houseId: '0x12' })).toThrow(/object id/)
    expect(() => parseDeployment({ ...d, house: { ...d.house, ballsPerRound: '1e2' } })).toThrow(/decimal/)
    expect(() => parseDeployment({ ...d, house: { ...d.house, rules: { ...d.house.rules, jackpotBps: 'x' } } })).toThrow(/rules/)
    const { rules: _, ...v1House } = d.house
    expect(() => parseDeployment({ ...d, house: { ...v1House, multipliersBps: ['10000'] } })).toThrow(/redeploy/)
  })

  it('converts the pay rules to physics numbers and back', () => {
    const rules = payRulesOf(SAMPLE.house.rules)
    expect(rules.storm).toEqual({ hoardPocket: 3, hitsForStorm: 4, stormMarbles: 20 })
    expect(rules.jackpot).toEqual({ mode: 'fixed', bps: 5_000_000 })
    expect(payRulesSettings(rules)).toEqual(SAMPLE.house.rules)
  })
})
