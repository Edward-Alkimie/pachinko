/**
 * Wallet ownership check for Django's account ↔ wallet link (docs/plans/leaderboard.md, SPEC.md §6):
 * does `signature` sign `message` as a Sui *personal message* from `address`?
 *
 * Uses @mysten/sui's verifyPersonalMessageSignature, so every Sui signature scheme works. With a chain
 * client it also verifies zkLogin signatures (e.g. Slush "sign in with Google" wallets); without one,
 * Ed25519 / Secp256k1 / Secp256r1 still work. A bad signature is an answer (`valid: false`), not an error.
 */
import type { ClientWithCoreApi } from '@mysten/sui/client'
import { verifyPersonalMessageSignature } from '@mysten/sui/verify'

/** Django's link message is ~200 characters; anything much longer is not ours. */
export const MAX_WALLET_MESSAGE = 1_000
const MAX_FIELD = 2_000

export interface WalletVerifyRequest {
  readonly message: string
  /** Base64 serialized Sui signature, as wallets return from signPersonalMessage. */
  readonly signature: string
  readonly address: string
}

export type WalletVerifyResult = { readonly valid: true } | { readonly valid: false; readonly reason: string }

export function parseWalletVerifyRequest(
  body: unknown,
): { ok: true; value: WalletVerifyRequest } | { ok: false; error: string } {
  if (typeof body !== 'object' || body === null) return { ok: false, error: 'body must be a JSON object' }
  const { message, signature, address } = body as Record<string, unknown>
  if (typeof message !== 'string' || typeof signature !== 'string' || typeof address !== 'string') {
    return { ok: false, error: 'message, signature and address must be strings' }
  }
  if (message.length === 0 || message.length > MAX_WALLET_MESSAGE) {
    return { ok: false, error: `message must be 1–${MAX_WALLET_MESSAGE} characters` }
  }
  if (signature.length > MAX_FIELD || address.length > MAX_FIELD) return { ok: false, error: 'field too long' }
  return { ok: true, value: { message, signature, address } }
}

export async function verifyWallet(
  request: WalletVerifyRequest,
  client?: ClientWithCoreApi,
): Promise<WalletVerifyResult> {
  try {
    await verifyPersonalMessageSignature(new TextEncoder().encode(request.message), request.signature, {
      address: request.address,
      client,
    })
    return { valid: true }
  } catch (error) {
    return { valid: false, reason: error instanceof Error ? error.message : String(error) }
  }
}
