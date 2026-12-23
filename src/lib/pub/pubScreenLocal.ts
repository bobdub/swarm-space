/**
 * pubScreenLocal — this device's side of the pub screen: whether you are up in
 * the lounge, your own volume, and what the player here reports. None of it is
 * shared; the film itself lives in `pubScreenStore`.
 */
import { useSyncExternalStore } from 'react';

export interface PubScreenPrefs {
  /** 0–100. */
  volume: number;
  muted: boolean;
  /** Keep the screen dark on this device only. */
  hidden: boolean;
}

export interface PubPlayerInfo {
  title: string;
  /** Seconds; 0 until known. */
  durationSec: number;
  live: boolean;
  /** The browser refused to start the film with sound until you click. */
  blocked: boolean;
  /** The film ran to its end. */
  finished: boolean;
  /** Why the film cannot play here, or null. */
  error: string | null;
}

interface PubScreenLocal { inside: boolean; prefs: PubScreenPrefs; player: PubPlayerInfo }

const KEY = 'swarm:pub-screen-prefs';
export const IDLE_PLAYER: PubPlayerInfo = { title: '', durationSec: 0, live: false, blocked: false, finished: false, error: null };

function loadPrefs(): PubScreenPrefs {
  const prefs: PubScreenPrefs = { volume: 70, muted: false, hidden: false };
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<PubScreenPrefs>;
    if (Number.isFinite(raw.volume)) prefs.volume = Math.min(100, Math.max(0, Math.round(raw.volume!)));
    prefs.muted = raw.muted === true;
    prefs.hidden = raw.hidden === true;
  } catch { /* fresh prefs */ }
  return prefs;
}

let local: PubScreenLocal = { inside: false, prefs: loadPrefs(), player: IDLE_PLAYER };
let playerName = 'Someone';
let joinHandler: (() => void) | null = null;
const listeners = new Set<() => void>();

function set(next: Partial<PubScreenLocal>) {
  local = { ...local, ...next };
  listeners.forEach((l) => { try { l(); } catch { /* ignore */ } });
}
function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => { listeners.delete(cb); };
}

export function getPubScreenLocal(): PubScreenLocal { return local; }
export function usePubScreenLocal(): PubScreenLocal {
  return useSyncExternalStore(subscribe, getPubScreenLocal, getPubScreenLocal);
}

export function setInsideLounge(inside: boolean): void {
  if (local.inside !== inside) set({ inside });
}

export function setPubScreenPrefs(patch: Partial<PubScreenPrefs>): void {
  const prefs = { ...local.prefs, ...patch };
  set({ prefs });
  try { localStorage.setItem(KEY, JSON.stringify(prefs)); } catch { /* private mode */ }
}

export function setPubPlayerInfo(patch: Partial<PubPlayerInfo>): void {
  const player = { ...local.player, ...patch };
  if ((Object.keys(player) as Array<keyof PubPlayerInfo>).every((k) => player[k] === local.player[k])) return;
  set({ player });
}

/** The name shown to others when you change what is on. */
export function setPubScreenName(name: string): void { playerName = name || 'Someone'; }
export function getPubScreenName(): string { return playerName; }

/** The 3D screen registers how to start its player from a click. */
export function setPubScreenJoin(fn: (() => void) | null): void { joinHandler = fn; }
/** Start the film from a click, for browsers that hold sound back until one. */
export function joinPubScreen(): void { joinHandler?.(); }
