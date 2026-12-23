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
 */
import { useSyncExternalStore } from 'react';
import { networkNow } from '@/lib/time/networkClock';
import { getActiveUniverse } from '@/lib/world/worldPlacementsStore';
import { firstYoutubeVideoId } from '@/lib/blogging/youtube';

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
}

/** On the wire the sender's clock rides along, so a skewed clock can be undone. */
export interface PubScreenMessage { state: PubScreenState; sentAt: number }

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
  const state = states.get(scope);
  return state ? { state, sentAt: networkNow() } : null;
}

/** Where the film should be right now, in seconds; below zero during the lead-in. */
export function screenPosition(state: PubScreenState, now: number = networkNow()): number {
  if (!state.playing) return state.positionSec;
  return state.positionSec + (now - state.anchorMs) / 1000;
}

function send(state: PubScreenState) {
  try { gossip?.({ state, sentAt: networkNow() }); } catch { /* offline is fine */ }
}

function change(patch: Pick<PubScreenState, 'videoId' | 'playing' | 'positionSec' | 'anchorMs'>, byName: string): PubScreenState {
  const scope = getActiveUniverse();
  const next: PubScreenState = {
    ...patch,
    positionSec: Math.min(MAX_POSITION_SEC, Math.max(0, patch.positionSec)),
    scope,
    rev: (states.get(scope)?.rev ?? 0) + 1,
    id: Math.random().toString(36).slice(2, 12).padEnd(10, '0'),
    byName: cleanName(byName),
  };
  states.set(scope, next);
  emit();
  send(next);
  return next;
}

/** Put a film on for the whole pub. */
export function showOnPubScreen(videoId: string, byName: string, startSec = 0): boolean {
  if (!VIDEO_ID.test(videoId)) return false;
  change({ videoId, playing: true, positionSec: startSec, anchorMs: networkNow() + LEAD_IN_MS }, byName);
  return true;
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
  return text.slice(0, MAX_NAME) || 'Someone';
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
  };
}

/** Take a peer's screen state if it is newer than ours, and pass it on once. */
export function acceptPeerPubScreen(payload: unknown, receivedAt: number = networkNow()): boolean {
  const msg = payload as Partial<PubScreenMessage> | null | undefined;
  const state = parseState(msg?.state);
  if (!state || !Number.isFinite(msg?.sentAt)) return false;
  const cur = states.get(state.scope);
  if (cur && (state.rev < cur.rev || (state.rev === cur.rev && state.id <= cur.id))) return false;
  const skew = receivedAt - msg!.sentAt!;
  if (Math.abs(skew) > CLOCK_SLACK_MS) state.anchorMs += skew;
  states.set(state.scope, state);
  emit();
  send(state);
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
