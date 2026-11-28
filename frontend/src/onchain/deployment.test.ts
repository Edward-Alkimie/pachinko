import { describe, expect, it } from 'vitest'
import kiana from '../../../chain/src/deployments/kiana.json'
import { selectDeployment } from './deployment'

const ID = (n: number) => `0x${n.toString(16).padStart(64, '0')}`
/** A deployment with the Lantern Falls House. */
const LANTERN = {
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
    operatorBondMist: '10',
    challengerBondMist: '10',
    challengeWindowMs: '30000',
    verifierStakeMist: '20',
    voteWindowMs: '60000',
  },
}
const FILES = { '../../../chain/src/deployments/lantern.json': LANTERN, '../../../chain/src/deployments/old.json': kiana }

describe('selectDeployment', () => {
  it('picks the named deployment file', () => {
    const setup = selectDeployment(FILES, 'lantern')
    expect(setup.enabled && setup.deployment.packageId).toBe(LANTERN.packageId)
  })

  it('turns on-chain play off, with the reason, for a deployment it cannot use', () => {
    // kiana.json predates the Lantern Falls House (no house.rules) until it is redeployed.
    if ('rules' in kiana.house) return
    expect(selectDeployment(FILES, 'old')).toMatchObject({ enabled: false, reason: /can't be used.*redeploy/ })
  })

  it('turns on-chain play off with a reason when unset, invalid or unknown', () => {
    expect(selectDeployment(FILES, undefined)).toMatchObject({ enabled: false, reason: /VITE_PACHINKO_DEPLOYMENT/ })
    expect(selectDeployment(FILES, '../x')).toMatchObject({ enabled: false, reason: /Invalid/ })
    expect(selectDeployment(FILES, 'kevin')).toMatchObject({ enabled: false, reason: /deploy:testnet/ })
  })
})
