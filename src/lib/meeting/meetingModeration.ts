/**
 * Host controls for meeting rooms: who is muted and who has been removed.
 *
 * There is no server to ask, so the host's device signs the whole list and
 * every device in the room applies it. The signing key is made for that one
 * room on the host's device. Others trust the first key that reaches them
 * over their own link to the peer named in the invite address, and after that
 * only lists signed by the same key, so no other guest can mute or remove
 * anyone, not even by passing on a message that claims to be the host's.
 *
 * Mute: the muted person's own device closes their microphone, and everybody
 * else's device silences them as well. Remove: every device ends its call with
 * them and ignores whatever they send to the room.
 */
import { useSyncExternalStore } from 'react';
import { arrayBufferToBase64, base64ToArrayBuffer } from '@/lib/crypto';
import {
  getLocalMeshPeerId,
  onSignal,
  removePeerFromRoom,
  sendRoomModeration,
  setRoomGuard,
} from '@/lib/streaming/webrtcSignalingBridge.standalone';
import { meetingHostPeerId } from './meetingRoom';

export interface MutedEntry {
  peerId: string;
  userId?: string;
  /** True while only the host can lift it. */
  locked: boolean;
  at: number;
}

export interface RemovedEntry {
  peerId: string;
  userId?: string;
  name?: string;
  at: number;
}

export interface MeetingModeration {
  seq: number;
  /** When true, people the host mutes may unmute themselves. */
  allowUnmute: boolean;
  muted: MutedEntry[];
  removed: RemovedEntry[];
}

export interface MeetingPerson {
  peerId: string;
  userId?: string;
  name?: string;
}

interface SignedList { body: string; sig: string }
interface HostRecord extends MeetingModeration { privateKey: string; publicKey: string }

const HOST_KEY = 'meeting-host:v1:';
const PIN_KEY = 'meeting-host-key:v1:';
const REMOVED_KEY = 'meeting-removed:v1:';
const MAX_ENTRIES = 500;
const MAX_BODY_CHARS = 200_000;
/** The list is sent again this often, for anyone who missed it. */
const REPEAT_MS = 15_000;
const ALGORITHM = { name: 'ECDSA', namedCurve: 'P-256' } as const;
const SIGNATURE = { name: 'ECDSA', hash: 'SHA-256' } as const;

const EMPTY: MeetingModeration = { seq: 0, allowUnmute: false, muted: [], removed: [] };
const lists = new Map<string, MeetingModeration>();
const hosts = new Map<string, HostRecord>();
const pins = new Map<string, string>();
/** Peer ids seen using a removed account, per room. */
const aliases = new Map<string, Set<string>>();
const listeners = new Set<() => void>();

const emit = () => listeners.forEach((l) => l());
const readStore = (store: Storage, key: string): string | null => { try { return store.getItem(key); } catch { return null; } };
const writeStore = (store: Storage, key: string, value: string) => { try { store.setItem(key, value); } catch { /* works for this visit */ } };
const dropStore = (store: Storage, key: string) => { try { store.removeItem(key); } catch { /* ignore */ } };

const samePerson = (entry: { peerId: string; userId?: string }, peerId: string, userId?: string) =>
  entry.peerId === peerId || (!!userId && entry.userId === userId);

export function getMeetingModeration(roomId: string): MeetingModeration {
  return lists.get(roomId) ?? EMPTY;
}

export function subscribeMeetingModeration(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useMeetingModeration(roomId: string): MeetingModeration {
  const read = () => getMeetingModeration(roomId);
  return useSyncExternalStore(subscribeMeetingModeration, read, read);
}

export function mutedEntryFor(list: MeetingModeration, peerId: string, userId?: string): MutedEntry | undefined {
  return list.muted.find((m) => samePerson(m, peerId, userId));
}

export function isRemovedFromMeeting(roomId: string, peerId: string, userId?: string): boolean {
  if (aliases.get(roomId)?.has(peerId)) return true;
  return getMeetingModeration(roomId).removed.some((r) => samePerson(r, peerId, userId));
}

/** Silenced by the host of `roomId`. A host's word counts in that room only. */
export function isSilencedByHost(roomId: string | undefined, peerId: string): boolean {
  return !!roomId && getMeetingModeration(roomId).muted.some((m) => m.locked && m.peerId === peerId);
}

/** This browser was removed from the room earlier, even if the host is not reachable now. */
export function wasRemovedHere(roomId: string): boolean {
  return readStore(localStorage, REMOVED_KEY + roomId) !== null;
}

export function rememberRemovedHere(roomId: string, removed: boolean): void {
  if (removed) writeStore(localStorage, REMOVED_KEY + roomId, String(Date.now()));
  else dropStore(localStorage, REMOVED_KEY + roomId);
}

function applyList(roomId: string, next: MeetingModeration): void {
  lists.set(roomId, next);
  // Learned again from whoever is still removed.
  aliases.delete(roomId);
  const self = getLocalMeshPeerId();
  for (const entry of next.removed) if (entry.peerId !== self) removePeerFromRoom(roomId, entry.peerId);
  emit();
}

const optionalText = (v: unknown, max: number): string | undefined =>
  typeof v === 'string' && v ? v.slice(0, max) : undefined;

function parseList(roomId: string, body: string): (MeetingModeration & { key: string }) | null {
  let raw: Record<string, unknown>;
  try { raw = JSON.parse(body) as Record<string, unknown>; } catch { return null; }
  if (!raw || raw.roomId !== roomId || typeof raw.key !== 'string') return null;
  if (!Number.isSafeInteger(raw.seq) || !Array.isArray(raw.muted) || !Array.isArray(raw.removed)) return null;
  const people = (list: unknown[]) => list.slice(0, MAX_ENTRIES)
    .filter((e): e is Record<string, unknown> => !!e && typeof e === 'object' && typeof (e as { peerId?: unknown }).peerId === 'string')
    .map((e) => ({
      peerId: (e.peerId as string).slice(0, 200),
      userId: optionalText(e.userId, 200),
      at: typeof e.at === 'number' ? e.at : 0,
      locked: e.locked === true,
      name: optionalText(e.name, 80),
    }));
  return {
    key: raw.key,
    seq: raw.seq as number,
    allowUnmute: raw.allowUnmute === true,
    muted: people(raw.muted).map(({ peerId, userId, at, locked }) => ({ peerId, userId, at, locked })),
    removed: people(raw.removed).map(({ peerId, userId, at, name }) => ({ peerId, userId, at, name })),
  };
}

/** Take in a signed list. `fromPeerId` is the direct link it arrived on, or null for a forwarded copy. */
export async function receiveMeetingModeration(roomId: string, fromPeerId: string | null, data: unknown): Promise<boolean> {
  const hostPeerId = meetingHostPeerId(roomId);
  if (!hostPeerId || hosts.has(roomId) || hostPeerId === getLocalMeshPeerId()) return false;
  const { body, sig } = (data ?? {}) as Partial<SignedList>;
  if (typeof body !== 'string' || typeof sig !== 'string' || body.length > MAX_BODY_CHARS) return false;
  const next = parseList(roomId, body);
  if (!next) return false;
  const pinned = () => pins.get(roomId) ?? readStore(sessionStorage, PIN_KEY + roomId);
  const known = pinned();
  if (known ? known !== next.key : fromPeerId !== hostPeerId) return false;
  if (known && next.seq <= (lists.get(roomId)?.seq ?? -1)) return false;
  try {
    const key = await crypto.subtle.importKey('spki', base64ToArrayBuffer(next.key), ALGORITHM, false, ['verify']);
    if (!await crypto.subtle.verify(SIGNATURE, key, base64ToArrayBuffer(sig), new TextEncoder().encode(body))) return false;
  } catch { return false; }
  // Another list may have been accepted while this one was being checked.
  const pinnedNow = pinned();
  if ((pinnedNow && pinnedNow !== next.key) || next.seq <= (lists.get(roomId)?.seq ?? -1)) return false;
  pins.set(roomId, next.key);
  writeStore(sessionStorage, PIN_KEY + roomId, next.key);
  const { key: _key, ...list } = next;
  applyList(roomId, list);
  return true;
}

// ── Host side ──────────────────────────────────────────────────────────

async function loadHost(roomId: string): Promise<HostRecord> {
  const held = hosts.get(roomId);
  if (held) return held;
  try {
    const saved = JSON.parse(readStore(localStorage, HOST_KEY + roomId) ?? 'null') as HostRecord | null;
    if (saved?.privateKey && saved.publicKey && Array.isArray(saved.muted) && Array.isArray(saved.removed)) {
      hosts.set(roomId, saved);
      return saved;
    }
  } catch { /* start a fresh list */ }
  const pair = await crypto.subtle.generateKey(ALGORITHM, true, ['sign', 'verify']);
  const [priv, pub] = await Promise.all([
    crypto.subtle.exportKey('pkcs8', pair.privateKey),
    crypto.subtle.exportKey('spki', pair.publicKey),
  ]);
  const raced = hosts.get(roomId);
  if (raced) return raced;
  const fresh: HostRecord = { ...EMPTY, seq: 1, privateKey: arrayBufferToBase64(priv), publicKey: arrayBufferToBase64(pub) };
  hosts.set(roomId, fresh);
  writeStore(localStorage, HOST_KEY + roomId, JSON.stringify(fresh));
  return fresh;
}

async function sendList(roomId: string, toPeerId?: string): Promise<void> {
  const host = hosts.get(roomId);
  if (!host) return;
  const { privateKey, publicKey, seq, allowUnmute, muted, removed } = host;
  const body = JSON.stringify({ roomId, key: publicKey, seq, allowUnmute, muted, removed });
  const key = await crypto.subtle.importKey('pkcs8', base64ToArrayBuffer(privateKey), ALGORITHM, false, ['sign']);
  const sig = arrayBufferToBase64(await crypto.subtle.sign(SIGNATURE, key, new TextEncoder().encode(body)));
  sendRoomModeration(roomId, { body, sig } satisfies SignedList, toPeerId);
}

function changeList(roomId: string, change: (list: MeetingModeration) => Partial<MeetingModeration>): void {
  const host = hosts.get(roomId);
  if (!host) return;
  const next: HostRecord = { ...host, ...change(host), seq: host.seq + 1 };
  hosts.set(roomId, next);
  writeStore(localStorage, HOST_KEY + roomId, JSON.stringify(next));
  applyList(roomId, { seq: next.seq, allowUnmute: next.allowUnmute, muted: next.muted, removed: next.removed });
  void sendList(roomId).catch((err) => console.warn('[Meeting] could not send host controls', err));
}

const without = <T extends { peerId: string; userId?: string }>(list: T[], who: MeetingPerson): T[] =>
  list.filter((e) => !samePerson(e, who.peerId, who.userId));

export function hostMute(roomId: string, who: MeetingPerson): void {
  changeList(roomId, (l) => ({
    muted: [...without(l.muted, who), { peerId: who.peerId, userId: who.userId, locked: !l.allowUnmute, at: Date.now() }].slice(-MAX_ENTRIES),
  }));
}

/** Lets them speak again; their own microphone button does the unmuting. */
export function hostLiftMute(roomId: string, who: MeetingPerson): void {
  changeList(roomId, (l) => ({ muted: without(l.muted, who) }));
}

export function hostSetAllowUnmute(roomId: string, allowUnmute: boolean): void {
  changeList(roomId, (l) => ({
    allowUnmute,
    // Allowing it frees everyone already muted; forbidding it only counts for mutes from now on.
    muted: allowUnmute ? l.muted.map((m) => ({ ...m, locked: false })) : l.muted,
  }));
}

export function hostRemove(roomId: string, who: MeetingPerson): void {
  changeList(roomId, (l) => ({
    muted: without(l.muted, who),
    removed: [...without(l.removed, who), { peerId: who.peerId, userId: who.userId, name: who.name?.slice(0, 80), at: Date.now() }].slice(-MAX_ENTRIES),
  }));
}

export function hostReadmit(roomId: string, who: MeetingPerson): void {
  changeList(roomId, (l) => ({ removed: without(l.removed, who) }));
}

/** Run the host's side of a room: load its list and hand it to everyone who arrives. */
export function startHosting(roomId: string): () => void {
  let stopped = false;
  void loadHost(roomId).then((host) => {
    if (stopped) return;
    applyList(roomId, { seq: host.seq, allowUnmute: host.allowUnmute, muted: host.muted, removed: host.removed });
    void sendList(roomId).catch(() => undefined);
  }).catch((err) => console.warn('[Meeting] host controls unavailable', err));
  const offSignal = onSignal((signal) => {
    if (signal.roomId === roomId && signal.msgType === 'join-room') void sendList(roomId, signal.from).catch(() => undefined);
  });
  const timer = setInterval(() => { void sendList(roomId).catch(() => undefined); }, REPEAT_MS);
  return () => { stopped = true; offSignal(); clearInterval(timer); };
}

setRoomGuard({
  isRemoved(roomId, peerId, userId) {
    if (!isRemovedFromMeeting(roomId, peerId, userId)) return false;
    if (!getMeetingModeration(roomId).removed.some((r) => r.peerId === peerId)) {
      // The removed account is back from another device: block that one too.
      const known = aliases.get(roomId) ?? new Set<string>();
      aliases.set(roomId, known);
      if (!known.has(peerId)) {
        known.add(peerId);
        removePeerFromRoom(roomId, peerId);
      }
    }
    return true;
  },
  hasRemoved: (roomId) => getMeetingModeration(roomId).removed.length > 0,
  onRemovedKnock(roomId, peerId) {
    if (hosts.has(roomId)) void sendList(roomId, peerId).catch(() => undefined);
  },
  onModeration(roomId, fromPeerId, data) {
    void receiveMeetingModeration(roomId, fromPeerId, data);
  },
});

/** Test-only reset. */
export function __resetMeetingModerationForTests(): void {
  lists.clear(); hosts.clear(); pins.clear(); aliases.clear();
}
