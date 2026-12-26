/**
 * State for the star hunt: your star log (finds per constellation), the
 * live gaze progress the HUD shows, and what the sky looks like from where
 * you stand right now, so the star log can check a sighting. The log belongs
 * to the account and goes only to the member's own devices
 * (`account/recordKinds.ts`). It persists in localStorage when that is
 * available and works without it.
 */
import { useSyncExternalStore } from 'react';
import { AccountValue } from '@/lib/account/accountValue';

export interface StarLogEntry {
  /** Night index of the first find. */
  firstNight: number;
  /** Night index of the latest find. */
  lastNight: number;
  /** Nights on which this figure was found. */
  count: number;
}

export interface StarHuntState {
  log: Record<string, StarLogEntry>;
  /** 0..1 hold progress for the on-screen ring (0 hides it). */
  progress: number;
}

const STORAGE_KEY = 'brain.starHunt.v1';

type StarLog = StarHuntState['log'];

export function isStarLogEntry(value: unknown): value is StarLogEntry {
  const e = value as StarLogEntry | null;
  return !!e && typeof e === 'object' && Number.isFinite(e.firstNight) && Number.isFinite(e.lastNight) && Number.isFinite(e.count) && e.count > 0;
}

const starLog = new AccountValue<StarLog>({
  key: STORAGE_KEY,
  parse: (raw) => {
    const log = (raw as { log?: unknown } | null | undefined)?.log;
    return log && typeof log === 'object' ? Object.fromEntries(Object.entries(log).filter(([, e]) => isStarLogEntry(e))) : {};
  },
  store: (log) => ({ log }),
});

let state: StarHuntState = { log: starLog.get(), progress: 0 };
const listeners = new Set<() => void>();
const foundListeners = new Set<(id: string, entry: StarLogEntry) => void>();

function set(next: StarHuntState) {
  state = next;
  listeners.forEach((l) => l());
}
// A find here, one from the member's other device, or another account's log.
starLog.subscribe(() => set({ ...state, log: starLog.get() }));

/** This account's log; null when none was ever stored here. */
export const starLogOf = (userId: string): StarLog | null => starLog.of(userId);

/** Put a figure in the log as another of the account's devices has it. */
export function takeStarLogEntry(userId: string, id: string, entry: StarLogEntry): void {
  starLog.put(userId, { ...starLog.of(userId), [id]: { firstNight: entry.firstNight, lastNight: entry.lastNight, count: entry.count } });
}

/** One figure logged on two devices: the earliest first night, the latest last one, the larger count. */
export function joinStarLogEntries(a: StarLogEntry, b: StarLogEntry): StarLogEntry {
  return { firstNight: Math.min(a.firstNight, b.firstNight), lastNight: Math.max(a.lastNight, b.lastNight), count: Math.max(a.count, b.count) };
}

export function getStarHunt(): StarHuntState {
  return state;
}

export function subscribeStarHunt(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useStarHunt(): StarHuntState {
  return useSyncExternalStore(subscribeStarHunt, getStarHunt, getStarHunt);
}

/** Whether `id` has already been logged on night `night`. */
export function foundTonight(id: string, night: number): boolean {
  return state.log[id]?.lastNight === night;
}

/** Log a find. Once per constellation per night. */
export function logFind(id: string, night: number): StarLogEntry | null {
  if (foundTonight(id, night)) return null;
  const prev = state.log[id];
  const entry: StarLogEntry = prev
    ? { firstNight: prev.firstNight, lastNight: night, count: prev.count + 1 }
    : { firstNight: night, lastNight: night, count: 1 };
  state = { ...state, progress: 0 };
  starLog.set((log) => ({ ...log, [id]: entry }));
  foundListeners.forEach((l) => l(id, entry));
  return entry;
}

/** Update the on-screen hold ring. Ignores changes too small to see. */
export function setGazeProgress(progress: number): void {
  if (Math.abs(progress - state.progress) < 0.02 && !(progress === 0 && state.progress !== 0)) return;
  set({ ...state, progress });
}

export function onStarFound(listener: (id: string, entry: StarLogEntry) => void): () => void {
  foundListeners.add(listener);
  return () => { foundListeners.delete(listener); };
}

/** Test hook: forget everything. */
export function resetStarHuntForTests(): void {
  starLog.set({});
  state = { log: {}, progress: 0 };
  skyView = { ...NO_VIEW };
  listeners.forEach((l) => l());
}

// Indoors flag, written by the bar each frame and read by the hunt. Plain
// variable, not React state: nothing renders from it.
let indoors = false;
export function setIndoors(value: boolean): void { indoors = value; }
export function isIndoors(): boolean { return indoors; }

// ── What you can see right now ───────────────────────────────────────

export interface SkyView {
  /** Shared night index (noon to noon at the village). */
  night: number;
  /** Stars are out bright enough to find figures. */
  dark: boolean;
  /** Under the bar's roof. */
  indoors: boolean;
}

const NO_VIEW: SkyView = { night: 0, dark: false, indoors: false };
let skyView: SkyView = { ...NO_VIEW };
const viewListeners = new Set<() => void>();

/**
 * Written by the sky (Constellations) a few times a second. Listeners only
 * hear when darkness or shelter changes, not every turn of the head.
 */
export function setSkyView(next: SkyView): void {
  const changed = next.dark !== skyView.dark || next.indoors !== skyView.indoors || next.night !== skyView.night;
  skyView = next;
  if (changed) viewListeners.forEach((l) => l());
}

export function getSkyView(): SkyView {
  return skyView;
}

export function useSkyView(): SkyView {
  return useSyncExternalStore(
    (l) => { viewListeners.add(l); return () => { viewListeners.delete(l); }; },
    getSkyView,
    getSkyView,
  );
}

export type SightingResult = 'logged' | 'already' | 'indoors' | 'daylight' | 'too-low';

/**
 * Log the figure you clicked or tapped in the sky. The sky has already
 * found which figure sits under the pointer; it counts outdoors, after
 * dark, high enough above the horizon, and once a night. The reply never
 * says where a figure is.
 */
export function logPointedFigure(
  id: string,
  at: { night: number; dark: boolean; indoors: boolean; highEnough: boolean },
): SightingResult {
  if (foundTonight(id, at.night)) return 'already';
  if (at.indoors) return 'indoors';
  if (!at.dark) return 'daylight';
  if (!at.highEnough) return 'too-low';
  return logFind(id, at.night) ? 'logged' : 'already';
}

/** What the sky says when a click on a figure does not count. */
export const SIGHTING_TEXT: Record<Exclude<SightingResult, 'logged'>, string> = {
  already: 'Already in your log tonight. Each figure counts once a night.',
  indoors: 'You can’t see the sky from in here. Step outside.',
  daylight: 'The stars aren’t out. Come back between dusk and dawn.',
  'too-low': 'It’s too close to the horizon to make out. Wait for it to climb higher.',
};
