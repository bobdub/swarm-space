/**
 * What passes between a bot's browser and the page owner's, and the keys that
 * vouch for it.
 *
 * Each bot makes a key for one invite. It proves it holds the link with an
 * HMAC over that key, signs every call with it, and the owner's grant names
 * it, so rights belong to the key and not to a connection.
 */
import { networkScoped } from '@/lib/blockchain/network';
import { arrayBufferToBase64, arrayBufferToHex, base64ToArrayBuffer } from '@/lib/crypto';
import { isIdentityProof, proveAs, provenBy, stableText, type IdentityProof } from '@/lib/p2p/identityProof';
import type { SiteContent } from '@/lib/sites/siteDocument';

export const HOTBOX_CHANNEL = networkScoped('hotbox');

/** Only direct links: a page is never passed through a public relay. */
export interface HotBoxMesh {
  send: (channel: string, peerId: string, payload: unknown) => Promise<boolean>;
  onMessage: (channel: string, handler: (peerId: string, payload: unknown) => void) => () => void;
  getPeerIds: () => string[];
  onPeersChange: (handler: () => void) => () => void;
}

/** The owner's signed word that one key may edit one page until one moment. */
export interface HotBoxGrant {
  v: 1;
  share: string;
  page: string;
  rights: 'edit';
  /** The bot's public key (base64 SPKI). */
  bot: string;
  botName: string;
  expiresAt: number;
  proof: IdentityProof;
}

export type Changes = Partial<SiteContent>;
export type HotBoxCall =
  | { op: 'request'; name: string }
  | { op: 'read' }
  | { op: 'write'; base: string; changes: Changes; note: string };

export type Standing = 'new' | 'waiting' | 'approved' | 'taken';
export type EndReason = 'expired' | 'revoked' | 'declined';
export type CallFailure = 'not-approved' | 'taken' | 'changed' | 'invalid' | 'gone' | 'failed';
export type CallReply =
  | { ok: true; content?: SiteContent; version?: string }
  | { ok: false; reason: CallFailure; message: string };

export type ToOwner =
  | { t: 'hello'; share: string; bot: string; proof: string }
  | { t: 'call'; id: string; n: number; body: string; sig: string };
export type ToBot =
  | { t: 'session'; nonce: string; standing: Standing; grant?: HotBoxGrant }
  | { t: 'standing'; standing: Standing; grant?: HotBoxGrant }
  /** Not a share this browser can answer for. */
  | { t: 'unknown' }
  /** This browser has lost the session: say hello again. */
  | { t: 'again' }
  | { t: 'ended'; reason: EndReason }
  | { t: 'reply'; id: string; reply: CallReply };

const ECDSA = { name: 'ECDSA', namedCurve: 'P-256' } as const;
const SIGN = { name: 'ECDSA', hash: 'SHA-256' } as const;
const BOT_NAME_MAX = 40;
const NOTE_MAX = 140;

const bytes = (text: string) => new Uint8Array(new TextEncoder().encode(text));

export const randomHex = (length: number): string =>
  Array.from(crypto.getRandomValues(new Uint8Array(length)), (b) => b.toString(16).padStart(2, '0')).join('');

// Control and direction-changing characters could make a name read as something else in the prompt.
// eslint-disable-next-line no-control-regex
const HIDDEN = /[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g;
const plain = (value: unknown, max: number) =>
  Array.from(typeof value === 'string' ? value.replace(HIDDEN, ' ').replace(/\s+/g, ' ').trim() : '').slice(0, max).join('');
export const cleanBotName = (value: unknown): string => plain(value, BOT_NAME_MAX) || 'Unnamed bot';
export const cleanNote = (value: unknown): string => plain(value, NOTE_MAX);

// ── Keys ─────────────────────────────────────────────────────────────────

export interface BotKeys { publicKey: string; privateKey: string }

export async function makeBotKeys(): Promise<BotKeys> {
  const pair = await crypto.subtle.generateKey(ECDSA, true, ['sign', 'verify']);
  return {
    publicKey: arrayBufferToBase64(await crypto.subtle.exportKey('spki', pair.publicKey)),
    privateKey: arrayBufferToBase64(await crypto.subtle.exportKey('pkcs8', pair.privateKey)),
  };
}

/** Six characters both screens show, so the owner can tell their own bot from a stranger with the link. */
export async function botCode(publicKey: string): Promise<string> {
  const hash = arrayBufferToHex(await crypto.subtle.digest('SHA-256', bytes(publicKey))).toUpperCase();
  return `${hash.slice(0, 3)}-${hash.slice(3, 6)}`;
}

const linkKey = (secret: string, use: 'sign' | 'verify') =>
  crypto.subtle.importKey('raw', bytes(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [use]);
const helloText = (share: string, bot: string) => bytes(`${HOTBOX_CHANNEL}:hello:v1\n${share}\n${bot}`);

export async function proveLink(secret: string, share: string, bot: string): Promise<string> {
  return arrayBufferToBase64(await crypto.subtle.sign('HMAC', await linkKey(secret, 'sign'), helloText(share, bot)));
}

export async function holdsLink(secret: string, share: string, bot: string, proof: string): Promise<boolean> {
  try {
    return await crypto.subtle.verify('HMAC', await linkKey(secret, 'verify'), base64ToArrayBuffer(proof), helloText(share, bot));
  } catch { return false; }
}

/** The nonce is the owner's and new for each session, and `n` only goes up, so no call can be played back. */
const callText = (share: string, nonce: string, { id, n, body }: { id: string; n: number; body: string }) =>
  bytes(`${HOTBOX_CHANNEL}:call:v1\n${share}\n${nonce}\n${id}\n${n}\n${body}`);

export async function signCall(keys: BotKeys, share: string, nonce: string, call: { id: string; n: number; body: string }): Promise<string> {
  const key = await crypto.subtle.importKey('pkcs8', base64ToArrayBuffer(keys.privateKey), ECDSA, false, ['sign']);
  return arrayBufferToBase64(await crypto.subtle.sign(SIGN, key, callText(share, nonce, call)));
}

export async function signedByBot(bot: string, share: string, nonce: string, call: { id: string; n: number; body: string; sig: string }): Promise<boolean> {
  try {
    const key = await crypto.subtle.importKey('spki', base64ToArrayBuffer(bot), ECDSA, false, ['verify']);
    return await crypto.subtle.verify(SIGN, key, base64ToArrayBuffer(call.sig), callText(share, nonce, call));
  } catch { return false; }
}

// ── Grants ───────────────────────────────────────────────────────────────

const grantText = ({ v, share, page, rights, bot, botName, expiresAt }: Omit<HotBoxGrant, 'proof'>) =>
  `${networkScoped('swarm-hotbox-grant')}:v1\n${stableText({ v, share, page, rights, bot, botName, expiresAt })}`;

/** Sign a grant as the page's owner, or null while their key is locked. */
export async function signGrant(ownerId: string, grant: Omit<HotBoxGrant, 'proof' | 'v' | 'rights'>): Promise<HotBoxGrant | null> {
  const unsigned = { v: 1 as const, rights: 'edit' as const, ...grant };
  const proof = await proveAs(ownerId, grantText(unsigned), new Date().toISOString());
  return proof && { ...unsigned, proof };
}

/** Whether the owner signed exactly this: this key, this page, this end. */
export async function grantCovers(
  grant: HotBoxGrant | undefined,
  { ownerId, share, page, bot, expiresAt }: { ownerId: string; share: string; page: string; bot: string; expiresAt: number },
): Promise<boolean> {
  return !!grant && grant.v === 1 && grant.rights === 'edit' && isIdentityProof(grant.proof)
    && grant.share === share && grant.page === page && grant.bot === bot && grant.expiresAt === expiresAt
    && provenBy(ownerId, grantText(grant), grant.proof);
}

// ── Messages in parts ────────────────────────────────────────────────────

const PART_CHARS = 16 * 1024;
/** A full page inside a signed call: escaping can make it four times as long. */
export const MAX_MESSAGE_CHARS = 2 * 1024 * 1024;
/** Enough for a hello, which is all a stranger may send. */
export const MAX_HELLO_CHARS = 2 * 1024;

interface Part { id: string; i: number; of: number; text: string }

/** Send one message, in parts when it is long. False when the peer is gone. */
export async function post(mesh: HotBoxMesh, peerId: string, message: ToOwner | ToBot): Promise<boolean> {
  const text = JSON.stringify(message);
  const id = randomHex(8);
  const of = Math.ceil(text.length / PART_CHARS);
  // All handed over in one go, so two messages never mix their parts.
  const sent = Array.from({ length: of }, (_, i) =>
    mesh.send(HOTBOX_CHANNEL, peerId, { id, i, of, text: text.slice(i * PART_CHARS, (i + 1) * PART_CHARS) } satisfies Part));
  try { return (await Promise.all(sent)).every(Boolean); } catch { return false; }
}

/** Puts messages back together: one at a time for each peer, never longer than allowed. */
export class Inbox {
  private readonly open = new Map<string, { id: string; next: number; text: string }>();

  take(peerId: string, raw: unknown, maxChars: number): Record<string, unknown> | null {
    const part = raw as Partial<Part> | null;
    if (!part || typeof part !== 'object' || typeof part.id !== 'string' || typeof part.text !== 'string') return null;
    if (!Number.isInteger(part.i) || !Number.isInteger(part.of)) return null;
    const held = part.i === 0 ? { id: part.id, next: 0, text: '' } : this.open.get(peerId);
    if (!held || held.id !== part.id || held.next !== part.i || held.text.length + part.text.length > maxChars) {
      this.open.delete(peerId);
      return null;
    }
    const text = held.text + part.text;
    if (held.next + 1 < part.of!) {
      this.open.set(peerId, { id: held.id, next: held.next + 1, text });
      return null;
    }
    this.open.delete(peerId);
    try {
      const message: unknown = JSON.parse(text);
      return message && typeof message === 'object' ? message as Record<string, unknown> : null;
    } catch { return null; }
  }

  forget(peerId: string): void { this.open.delete(peerId); }
}
