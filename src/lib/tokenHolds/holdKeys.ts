/**
 * holdKeys — the key pair of a hold.
 *
 * Tokens set aside for a bounty, an airdrop or a drop are sent to an account
 * of their own, a hold: a fresh P-256 key pair whose id is worked out like any
 * member's. So the ledger's ordinary rules cover it (signed, funded, spent
 * once) and devices on an older release accept its transfers too.
 *
 * A bounty's or airdrop's key travels sealed under the owner's identity key,
 * so only the owner can pay from it, on any of their devices.
 */
import { arrayBufferToBase64, base64ToArrayBuffer, computeUserId, genIdentityKeyPair } from '@/lib/crypto';

export interface HoldKey { id: string; publicKey: string; privateKey: string }

export async function makeHoldKey(): Promise<HoldKey> {
  const { publicKey, privateKey } = await genIdentityKeyPair();
  return { id: await computeUserId(publicKey), publicKey, privateKey };
}

async function sealingKey(identityPrivateKey: string, holdId: string): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', base64ToArrayBuffer(identityPrivateKey), 'HKDF', false, ['deriveKey']);
  const text = new TextEncoder();
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: text.encode(holdId), info: text.encode('swarm-token-hold-v1') },
    base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
  );
}

export async function sealHoldKey(hold: HoldKey, identityPrivateKey: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await sealingKey(identityPrivateKey, hold.id), base64ToArrayBuffer(hold.privateKey));
  return `${arrayBufferToBase64(iv.buffer)}.${arrayBufferToBase64(sealed)}`;
}

export async function openHoldKey(
  hold: { holdId: string; holdPublicKey: string; sealedKey: string }, identityPrivateKey: string,
): Promise<HoldKey> {
  const [iv, sealed] = hold.sealedKey.split('.');
  const raw = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: base64ToArrayBuffer(iv) }, await sealingKey(identityPrivateKey, hold.holdId), base64ToArrayBuffer(sealed),
  );
  return { id: hold.holdId, publicKey: hold.holdPublicKey, privateKey: arrayBufferToBase64(raw) };
}
