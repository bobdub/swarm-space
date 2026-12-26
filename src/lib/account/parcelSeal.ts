/**
 * parcelSeal — locking an account's own state so that other peers can carry it.
 *
 * The key is worked out from the account's private key (HKDF, then AES-GCM), so
 * every device of the account has it and nobody else can. The private key
 * itself is never sent, and nothing can be sealed or opened while it is locked.
 * A carrier learns whose parcel it is, when it was sealed and how big it is.
 */
import { getCachedPrivateKey } from '@/lib/auth';
import { arrayBufferToBase64, base64ToArrayBuffer, sha256 } from '@/lib/crypto';
import { proveAs, provenBy } from '@/lib/p2p/identityProof';
import type { Parcel } from './parcelStore';

const encode = (text: string) => new TextEncoder().encode(text) as Uint8Array<ArrayBuffer>;
const bound = (p: Pick<Parcel, 'owner' | 'device' | 'at'>) => `account-parcel:v1\n${p.owner}\n${p.device}\n${p.at}`;
const signedText = async (p: Omit<Parcel, 'proof'>) => `${bound(p)}\n${p.iv}\n${await sha256(encode(p.data))}`;

export async function parcelKey(privateKey: string): Promise<CryptoKey> {
  const key = await crypto.subtle.importKey('pkcs8', base64ToArrayBuffer(privateKey), { name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign']);
  // The number itself: two devices may keep the same key in different wrappings.
  const { d } = await crypto.subtle.exportKey('jwk', key);
  const secret = await crypto.subtle.importKey('raw', encode(d!), 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: encode('swarm-space'), info: encode('account-parcel:v1') },
    secret, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
  );
}

async function key(): Promise<CryptoKey | null> {
  const privateKey = await getCachedPrivateKey();
  return privateKey ? parcelKey(privateKey) : null;
}

const through = async (bytes: Uint8Array<ArrayBuffer>, stream: CompressionStream | DecompressionStream) =>
  new Uint8Array(await new Response(new Response(bytes).body!.pipeThrough(stream)).arrayBuffer());

/** Null while the account is locked. */
export async function sealParcel(owner: string, device: string, at: number, state: unknown): Promise<Parcel | null> {
  const lock = await key();
  if (!lock) return null;
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const packed = await through(encode(JSON.stringify(state)), new CompressionStream('gzip'));
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: encode(bound({ owner, device, at })) }, lock, packed);
  const parcel = { owner, device, at, iv: arrayBufferToBase64(iv.buffer), data: arrayBufferToBase64(data) };
  const proof = await proveAs(owner, await signedText(parcel), new Date(at).toISOString());
  return proof && { ...parcel, proof };
}

/** Null when it is not this account's, or the account is locked. */
export async function openParcel(parcel: Parcel): Promise<unknown> {
  const lock = await key();
  if (!lock) return null;
  try {
    const packed = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: base64ToArrayBuffer(parcel.iv), additionalData: encode(bound(parcel)) }, lock, base64ToArrayBuffer(parcel.data),
    );
    return JSON.parse(new TextDecoder().decode(await through(new Uint8Array(packed), new DecompressionStream('gzip'))));
  } catch { return null; }
}

/** Was it really sealed by its owner? Any peer can tell without opening it. */
export async function isParcelGenuine(parcel: Parcel): Promise<boolean> {
  return provenBy(parcel.owner, await signedText(parcel), parcel.proof);
}
