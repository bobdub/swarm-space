/**
 * Proof that a member wrote something: their identity key's signature over the
 * exact words. The member id is the hash of that key, so any peer can check a
 * proof on its own, with nothing to look up.
 */
import { base64ToArrayBuffer, computeUserId } from '../crypto';

export interface IdentityProof {
  /** The member's public key (base64), which hashes to their id. */
  publicKey: string;
  signedAt: string;
  signature: string;
}

const ECDSA = { name: 'ECDSA', namedCurve: 'P-256' } as const;
const MAX_KEYS = 500;
const keys = new Map<string, Promise<CryptoKey>>();

function toBase64(bytes: Uint8Array): string {
  let text = '';
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text);
}

function verifyKey(publicKey: string): Promise<CryptoKey> {
  const known = keys.get(publicKey);
  if (known) return known;
  const raw = base64ToArrayBuffer(publicKey);
  // Accounts recovered from a private key keep the raw point form.
  const key = crypto.subtle.importKey('spki', raw, ECDSA, false, ['verify'])
    .catch(() => crypto.subtle.importKey('raw', raw, ECDSA, false, ['verify']));
  if (keys.size >= MAX_KEYS) keys.clear();
  keys.set(publicKey, key);
  return key;
}

/**
 * JSON with keys in one fixed order and empty fields left out, so a record
 * signs the same before and after it has travelled or been stored.
 */
export function stableText(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((v) => stableText(v ?? null)).join(',')}]`;
  if (value && typeof value === 'object') {
    const row = value as Record<string, unknown>;
    const names = Object.keys(row).filter((k) => row[k] !== undefined && row[k] !== null).sort();
    return `{${names.map((k) => `${JSON.stringify(k)}:${stableText(row[k])}`).join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

export function isIdentityProof(value: unknown): value is IdentityProof {
  const p = value as IdentityProof | null;
  return !!p && typeof p === 'object'
    && [p.publicKey, p.signature].every((s) => typeof s === 'string' && s.length > 0 && s.length <= 1024)
    && typeof p.signedAt === 'string' && Number.isFinite(Date.parse(p.signedAt));
}

function message(text: string, signedAt: string): Uint8Array<ArrayBuffer> {
  return new Uint8Array(new TextEncoder().encode(`${text}\n${signedAt}`));
}

/** Sign as `userId`, or null when their key isn't at hand (locked, signed out, someone else). */
export async function proveAs(userId: string, text: string, signedAt: string): Promise<IdentityProof | null> {
  try {
    const { getCurrentUser } = await import('../auth');
    if (!userId || getCurrentUser()?.id !== userId) return null;
    const { getSynapseSigner } = await import('./synapseSigner');
    const signer = await getSynapseSigner();
    // With no identity key at hand the signer is this tab's own key, which proves nobody.
    if (!signer || (await computeUserId(signer.publicKey)) !== userId) return null;
    return { publicKey: signer.publicKey, signedAt, signature: toBase64(await signer.sign(message(text, signedAt))) };
  } catch {
    return null;
  }
}

/** Sign with a key held here for somebody else: a caretaker's bot (`agents/agentStore.ts`). */
export async function proveWith(
  keys: { publicKey: string; privateKey: string }, text: string, signedAt: string,
): Promise<IdentityProof> {
  const key = await crypto.subtle.importKey('pkcs8', base64ToArrayBuffer(keys.privateKey), ECDSA, false, ['sign']);
  const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, message(text, signedAt));
  return { publicKey: keys.publicKey, signedAt, signature: toBase64(new Uint8Array(signature)) };
}

/** True when `proof` is `userId`'s own signature over `text`. */
export async function provenBy(userId: string, text: string, proof: unknown): Promise<boolean> {
  if (!userId || !isIdentityProof(proof)) return false;
  try {
    if ((await computeUserId(proof.publicKey)) !== userId) return false;
    return await crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      await verifyKey(proof.publicKey),
      base64ToArrayBuffer(proof.signature),
      message(text, proof.signedAt),
    );
  } catch {
    return false;
  }
}
