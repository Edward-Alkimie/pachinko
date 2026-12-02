/**
 * POST /wallet/verify: does `signature` sign `message` as a personal message from `address`?
 * Django calls this to link a Sui wallet to an account (docs/plans/leaderboard.md). A real Ed25519
 * key signs here; zkLogin wallets take the same path with a chain client.
 */
import type { AddressInfo } from 'node:net'
import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createApp } from '../src/app'
import { MAX_WALLET_MESSAGE, parseWalletVerifyRequest, verifyWallet } from '../src/wallet'

const keypair = Ed25519Keypair.generate()
const address = keypair.toSuiAddress()
const other = Ed25519Keypair.generate().toSuiAddress()
const MESSAGE = `Project Pachinko: link this wallet to account "kevin".\nWallet: ${address}\nNonce: ${'ab'.repeat(16)}\nIssued: 2026-12-01T00:00:00Z`

const sign = async (message: string) =>
  (await keypair.signPersonalMessage(new TextEncoder().encode(message))).signature

describe('verifyWallet', () => {
  it('accepts a signature of the message by the address', async () => {
    expect(await verifyWallet({ message: MESSAGE, signature: await sign(MESSAGE), address })).toEqual({ valid: true })
  })

  it('rejects another address, a changed message, or a junk signature', async () => {
    const signature = await sign(MESSAGE)
    expect((await verifyWallet({ message: MESSAGE, signature, address: other })).valid).toBe(false)
    expect((await verifyWallet({ message: `${MESSAGE}!`, signature, address })).valid).toBe(false)
    const junk = await verifyWallet({ message: MESSAGE, signature: 'AAAA', address })
    expect(junk.valid).toBe(false)
    expect(!junk.valid && junk.reason).toBeTruthy()
  })
})

describe('parseWalletVerifyRequest', () => {
  it('needs message, signature and address as strings', () => {
    expect(parseWalletVerifyRequest({ message: 'm', signature: 's', address: 'a' })).toEqual({
      ok: true,
      value: { message: 'm', signature: 's', address: 'a' },
    })
    expect(parseWalletVerifyRequest(null).ok).toBe(false)
    expect(parseWalletVerifyRequest({ message: 'm', signature: 's' }).ok).toBe(false)
    expect(parseWalletVerifyRequest({ message: 1, signature: 's', address: 'a' }).ok).toBe(false)
    expect(parseWalletVerifyRequest({ message: 'x'.repeat(MAX_WALLET_MESSAGE + 1), signature: 's', address: 'a' }).ok).toBe(false)
  })
})

describe('POST /wallet/verify', () => {
  const server = createApp()
  let baseUrl = ''
  beforeAll(async () => {
    await new Promise<void>((resolve) => server.listen(0, resolve))
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  })
  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()))
  })

  const post = (body: string) =>
    fetch(`${baseUrl}/wallet/verify`, { method: 'POST', headers: { 'content-type': 'application/json' }, body })

  it('answers valid / invalid with 200', async () => {
    const signature = await sign(MESSAGE)
    const good = await post(JSON.stringify({ message: MESSAGE, signature, address }))
    expect(good.status).toBe(200)
    expect(await good.json()).toEqual({ valid: true })
    const bad = await post(JSON.stringify({ message: MESSAGE, signature, address: other }))
    expect(bad.status).toBe(200)
    expect(((await bad.json()) as { valid: boolean }).valid).toBe(false)
  })

  it('answers 400 to a malformed request', async () => {
    expect((await post('not json')).status).toBe(400)
    expect((await post(JSON.stringify({ message: MESSAGE }))).status).toBe(400)
  })
})
