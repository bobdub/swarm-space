/**
 * pubScreenStore — what is showing on the pub's big screen, shared by
 * everyone in the same Brain.
 *
 * There is no host. The state is a video plus a point on the shared network
 * clock (`networkNow`): "at `anchorMs` the film was at `positionSec`". Every
 * player works out where the film should be right now and follows that, so
 * nobody's buffering holds the room back and a late arrival drops in at the
 * right second.
 *
 * Changes are last-writer-wins on `rev` (ties settle on `id`, so all peers
 * pick the same winner) and each accepted change is passed on once, which
 * reaches peers that share no direct link.
 *
 * While somebody has reserved the screen (`screenReservations.ts`), only
 * changes signed with that member's identity key count, whatever their `rev`.
 */
import { useSyncExternalStore } from 'react';
import { toast } from 'sonner';
import { getCachedPrivateKey, getCurrentUser } from '@/lib/auth';
import { networkNow } from '@/lib/time/networkClock';
import { canonicalJsonBytes } from '@/lib/utils/canonicalJson';
import { signedByOwner, signWithIdentity } from '@/lib/world/landClaimsStore';
import { getActiveUniverse } from '@/lib/world/worldPlacementsStore';
import { firstYoutubeVideoId } from '@/lib/blogging/youtube';
import {
  acceptPeerReservation, buyScreenTime, listReservations, MAX_RESERVATIONS, screenHolder, type ScreenReservation,
} from '@/lib/pub/screenReservations';
import type { VaultCurrency, VaultPrice } from '@/lib/blockchain/vaultSale';

export interface PubScreenState {
  /** Which Brain's pub this is (universe key), so project pubs stay apart. */
  scope: string;
  /** YouTube id, or null when the screen is off. */
  videoId: string | null;
  playing: boolean;
  /** Film position, in seconds, at `anchorMs`. */
  positionSec: number;
  /** Network-clock time the position refers to. */
  anchorMs: number;
  rev: number;
  /** Random per change: identifies it, and breaks ties on `rev`. */
  id: string;
  /** Who made the last change (display only). */
  byName: string;
  /** Who signed the change: always there on one made by whoever reserved the screen. */
  signed?: ScreenSignature;
}

export interface ScreenSignature { ownerId: string; publicKey: string; signature: string }

/** On the wire the sender's clock rides along, so a skewed clock can be undone. */
export interface PubScreenMessage {
  /** Null when only reservations are sent. */
  state: PubScreenState | null;
  sentAt: number;
  scope?: string;
  reservations?: ScreenReservation[];
}

/** A new film starts this long after it is chosen, so every player can load it. */
export const LEAD_IN_MS = 2500;
/** Clock disagreement beyond ordinary network delay: re-base on our own clock. */
const CLOCK_SLACK_MS = 1500;
/** Longest position accepted (YouTube's own limit is 12 h; live runs longer). */
const MAX_POSITION_SEC = 7 * 24 * 3600;
const MAX_REV = 1_000_000_000;
const MAX_NAME = 40;
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

const states = new Map<string, PubScreenState>();
const listeners = new Set<() => void>();
let gossip: ((msg: PubScreenMessage) => void) | null = null;
let askPeers: ((scope: string) => void) | null = null;

function emit() {
  listeners.forEach((l) => { try { l(); } catch { /* ignore */ } });
}
export function subscribePubScreen(cb: () => void): () => void {
  listeners.add(cb);
  return () => { listeners.delete(cb); };
}

export function attachPubScreenGossip(fn: ((msg: PubScreenMessage) => void) | null): void { gossip = fn; }
export function attachPubScreenAsk(fn: ((scope: string) => void) | null): void { askPeers = fn; }

/** Ask connected peers what is on in this Brain's pub. */
export function askForPubScreen(): void {
  try { askPeers?.(getActiveUniverse()); } catch { /* offline is fine */ }
}

export function getPubScreen(scope: string = getActiveUniverse()): PubScreenState | null {
  return states.get(scope) ?? null;
}

export function usePubScreen(): PubScreenState | null {
  return useSyncExternalStore(subscribePubScreen, () => getPubScreen(), () => null);
}

export function pubScreenMessage(scope: string): PubScreenMessage | null {
  const held = states.get(scope) ?? null;
  // One still being signed goes out by itself in a moment.
  const state = held?.signed?.signature === '' ? null : held;
  const reservations = listReservations(scope).slice(-MAX_RESERVATIONS);
  return state || reservations.length ? { state, sentAt: networkNow(), scope, reservations } : null;
}

/** Where the film should be right now, in seconds; below zero during the lead-in. */
export function screenPosition(state: PubScreenState, now: number = networkNow()): number {
  if (!state.playing) return state.positionSec;
  return state.positionSec + (now - state.anchorMs) / 1000;
}

function send(scope: string) {
  const msg = pubScreenMessage(scope);
  try { if (msg) gossip?.(msg); } catch { /* offline is fine */ }
}

/** Everything that decides what plays and where, so whoever passes a change on can't alter it. */
function signedBytes({ scope, videoId, playing, positionSec, anchorMs, rev, id, byName }: PubScreenState): Uint8Array {
  return canonicalJsonBytes({ type: 'pub_screen', scope, videoId, playing, positionSec, anchorMs, rev, id, byName });
}

async function signAndSend(state: PubScreenState): Promise<void> {
  try {
    const key = await getCachedPrivateKey();
    if (!key) throw new Error('locked');
    const signature = await signWithIdentity(signedBytes(state), key);
    // A newer change has its own signature on the way.
    if (states.get(state.scope) !== state) return;
    states.set(state.scope, { ...state, signed: { ...state.signed!, signature } });
    emit();
    send(state.scope);
  } catch {
    toast.error('Nobody else can see that change, because your wallet is locked. Sign in again to use your screen.', { id: 'pub-screen-locked' });
  }
}

/** The member who really signed this state, or null. */
async function signerOf(state: PubScreenState): Promise<string | null> {
  const s = state.signed;
  return s && await signedByOwner(signedBytes(state), s.signature, s.publicKey, s.ownerId) ? s.ownerId : null;
}

function change(patch: Pick<PubScreenState, 'videoId' | 'playing' | 'positionSec' | 'anchorMs'>, byName: string): boolean {
  const scope = getActiveUniverse();
  const holder = screenHolder(scope);
  const me = getCurrentUser();
  if (holder && holder.ownerId !== me?.id) return false;
  const next: PubScreenState = {
    ...patch,
    positionSec: Math.min(MAX_POSITION_SEC, Math.max(0, patch.positionSec)),
    scope,
    rev: (states.get(scope)?.rev ?? 0) + 1,
    id: Math.random().toString(36).slice(2, 12).padEnd(10, '0'),
    byName: cleanName(byName),
    ...(holder && me && { signed: { ownerId: me.id, publicKey: me.publicKey, signature: '' } }),
  };
  states.set(scope, next);
  emit();
  if (holder) void signAndSend(next);
  else send(scope);
  return true;
}

/** Pay for the screen, and make what is on it the payer's, so that nobody else can change it. */
export async function reservePubScreen(quarters: number, currency: VaultCurrency, price: VaultPrice, byName: string): Promise<void> {
  const scope = getActiveUniverse();
  await buyScreenTime(quarters, currency, price, byName);
  send(scope);
  // Gone to another Brain while it was being paid.
  if (getActiveUniverse() !== scope) return;
  const cur = states.get(scope);
  const holder = screenHolder(scope);
  if (holder && cur?.signed?.ownerId === holder.ownerId) return;
  change({ videoId: cur?.videoId ?? null, playing: cur?.playing ?? false, positionSec: cur?.positionSec ?? 0, anchorMs: cur?.anchorMs ?? networkNow() }, byName);
}

/** Put a film on for the whole pub. */
export function showOnPubScreen(videoId: string, byName: string, startSec = 0): boolean {
  if (!VIDEO_ID.test(videoId)) return false;
  return change({ videoId, playing: true, positionSec: startSec, anchorMs: networkNow() + LEAD_IN_MS }, byName);
}

export function setPubScreenPlaying(playing: boolean, byName: string): void {
  const cur = getPubScreen();
  if (!cur?.videoId || cur.playing === playing) return;
  const now = networkNow();
  change({ videoId: cur.videoId, playing, positionSec: screenPosition(cur, now), anchorMs: now }, byName);
}

export function seekPubScreen(positionSec: number, byName: string): void {
  const cur = getPubScreen();
  if (!cur?.videoId || !Number.isFinite(positionSec)) return;
  change({ videoId: cur.videoId, playing: cur.playing, positionSec, anchorMs: networkNow() }, byName);
}

/** Start the same film again from the top. */
export function replayPubScreen(byName: string): void {
  const cur = getPubScreen();
  if (cur?.videoId) showOnPubScreen(cur.videoId, byName);
}

export function turnOffPubScreen(byName: string): void {
  if (!getPubScreen()?.videoId) return;
  change({ videoId: null, playing: false, positionSec: 0, anchorMs: networkNow() }, byName);
}

function cleanName(name: unknown): string {
  // eslint-disable-next-line no-control-regex
  const text = typeof name === 'string' ? name.replace(/[\u0000-\u001f\u007f]/g, '').trim() : '';
  return text.slice(0, MAX_NAME).trim() || 'Someone';
}

function parseState(raw: unknown): PubScreenState | null {
  const s = raw as Partial<PubScreenState> | null | undefined;
  if (!s || typeof s !== 'object') return null;
  if (typeof s.scope !== 'string' || !s.scope || s.scope.length > 200) return null;
  if (s.videoId !== null && !(typeof s.videoId === 'string' && VIDEO_ID.test(s.videoId))) return null;
  if (typeof s.playing !== 'boolean') return null;
  if (!Number.isFinite(s.positionSec) || s.positionSec! < 0 || s.positionSec! > MAX_POSITION_SEC) return null;
  if (!Number.isFinite(s.anchorMs)) return null;
  if (!Number.isSafeInteger(s.rev) || s.rev! < 1 || s.rev! > MAX_REV) return null;
  if (typeof s.id !== 'string' || !/^[a-z0-9]{4,20}$/.test(s.id)) return null;
  return {
    scope: s.scope,
    videoId: s.videoId,
    playing: s.playing && s.videoId !== null,
    positionSec: s.positionSec!,
    anchorMs: s.anchorMs!,
    rev: s.rev!,
    id: s.id,
    byName: cleanName(s.byName),
    ...readSignature(s.signed),
  };
}

function readSignature(raw: unknown): { signed?: ScreenSignature } {
  const s = raw as Partial<ScreenSignature> | null | undefined;
  const ok = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 1024;
  return ok(s?.ownerId) && ok(s.publicKey) && ok(s.signature) ? { signed: { ownerId: s.ownerId, publicKey: s.publicKey, signature: s.signature } } : {};
}

/** Take everything a peer says about a screen: who has reserved it, then what is on. */
export async function receivePubScreen(payload: unknown, receivedAt: number = networkNow()): Promise<void> {
  const msg = payload as Partial<PubScreenMessage> | null | undefined;
  const scope = msg?.scope ?? msg?.state?.scope;
  if (typeof scope !== 'string') return;
  let news = false;
  if (Array.isArray(msg!.reservations)) {
    for (const raw of msg!.reservations.slice(0, MAX_RESERVATIONS)) news = await acceptPeerReservation(raw, scope) || news;
  }
  const state = parseState(msg!.state);
  const cur = states.get(scope);
  // An unsigned copy of a signed change, passed on by an older release, is still worth replacing.
  const known = !!state && cur?.id === state.id && (!!cur.signed || !state.signed);
  const passedOn = !!state && !known && state.scope === scope && acceptPeerPubScreen(payload, receivedAt, await signerOf(state));
  if (news) {
    emit();
    if (!passedOn) send(scope);
  }
}

/**
 * Take a peer's screen state if it is newer than ours, and pass it on once.
 * `signerId` is who was found to have signed it. On a reserved screen only
 * the holder's own changes count, and they win over anything made before.
 */
export function acceptPeerPubScreen(payload: unknown, receivedAt: number = networkNow(), signerId: string | null = null): boolean {
  const msg = payload as Partial<PubScreenMessage> | null | undefined;
  const state = parseState(msg?.state);
  if (!state || !Number.isFinite(msg?.sentAt)) return false;
  if (!signerId) delete state.signed;
  const holder = screenHolder(state.scope);
  if (holder && signerId !== holder.ownerId) return false;
  const cur = states.get(state.scope);
  const takesOver = !!holder && cur?.signed?.ownerId !== holder.ownerId;
  if (cur && !takesOver && (state.rev < cur.rev || (state.rev === cur.rev && state.id <= cur.id))) return false;
  const skew = receivedAt - msg!.sentAt!;
  // A signed change keeps its own time: `sentAt` is only what the sender says, and connected clocks agree.
  if (!signerId && Math.abs(skew) > CLOCK_SLACK_MS) state.anchorMs += skew;
  states.set(state.scope, state);
  emit();
  send(state.scope);
  return true;
}

/** Read a pasted YouTube link (or a bare id), with its start time if it has one. */
export function parseVideoInput(input: string): { videoId: string; startSec: number } | null {
  const text = input.trim();
  if (VIDEO_ID.test(text)) return { videoId: text, startSec: 0 };
  const link = /^(https?:\/\/|www\.)/i.test(text) ? text : `https://${text}`;
  const videoId = firstYoutubeVideoId(link);
  if (!videoId || !VIDEO_ID.test(videoId)) return null;
  const t = /[?&#](?:t|start)=(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?(?:&|$)/i.exec(link);
  const startSec = t ? Number(t[1] ?? 0) * 3600 + Number(t[2] ?? 0) * 60 + Number(t[3] ?? 0) : 0;
  return { videoId, startSec };
}

/** Test-only reset. */
export function __resetPubScreen(): void {
  states.clear();
  gossip = null;
  askPeers = null;
  emit();
}
