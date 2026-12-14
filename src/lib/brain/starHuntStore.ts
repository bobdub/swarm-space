/**
 * Device-local state for the star hunt: your star log (finds per
 * constellation), the live gaze progress the HUD shows, and what the sky
 * looks like from where you stand right now, so the star log can check a
 * sighting. Nothing here is sent to peers. The log persists in
 * localStorage when it is available and works without it.
 */
import { useSyncExternalStore } from 'react';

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

function load(): Pick<StarHuntState, 'log'> {
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY);
    if (!raw) return { log: {} };
    const parsed = JSON.parse(raw) as Partial<StarHuntState>;
    return { log: parsed.log && typeof parsed.log === 'object' ? parsed.log : {} };
  } catch {
    return { log: {} };
  }
}

function save(s: StarHuntState): void {
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify({ log: s.log }));
  } catch {
    /* private mode or storage blocked: the hunt still works this session */
  }
}

let state: StarHuntState = { ...load(), progress: 0 };
const listeners = new Set<() => void>();
const foundListeners = new Set<(id: string, entry: StarLogEntry) => void>();

function set(next: StarHuntState) {
  state = next;
  listeners.forEach((l) => l());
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
  const next = { ...state, log: { ...state.log, [id]: entry }, progress: 0 };
  save(next);
  set(next);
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
  /** The figure whose centre sits within the spotting cone of your view, if any. */
  inView: string | null;
  /** A figure in that cone that is still too close to the horizon to count. */
  tooLow: string | null;
}

const NO_VIEW: SkyView = { night: 0, dark: false, indoors: false, inView: null, tooLow: null };
let skyView: SkyView = { ...NO_VIEW };
const viewListeners = new Set<() => void>();

/**
 * Written by the sky (Constellations) a few times a second. Listeners only
 * hear when darkness or shelter changes, not every turn of the head; the
 * star log reads `inView` at the moment you press a button.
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

export type SightingResult = 'logged' | 'already' | 'indoors' | 'daylight' | 'too-low' | 'not-in-view';

/**
 * Log a sighting you name yourself: you point at the sky and say "that's
 * the Cat". It counts only if that figure is the one in the middle of your
 * view, outdoors, after dark, and high enough above the horizon. The reply
 * never says where a figure is, so naming every figure in turn while sweeping
 * the sky gains nothing over learning the shapes.
 */
export function logSighting(id: string): SightingResult {
  const v = skyView;
  if (foundTonight(id, v.night)) return 'already';
  if (v.indoors) return 'indoors';
  if (!v.dark) return 'daylight';
  if (v.inView === id) return logFind(id, v.night) ? 'logged' : 'already';
  if (v.tooLow === id) return 'too-low';
  return 'not-in-view';
}

/**
 * Log the figure you clicked or tapped in the sky. The sky has already
 * found which figure sits under the pointer; this applies the same rules
 * as the star log (outdoors, after dark, high enough, once a night).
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

/** What the star log and the sky say when a sighting does not count. */
export const SIGHTING_TEXT: Record<Exclude<SightingResult, 'logged'>, string> = {
  already: 'Already in your log tonight. Each figure counts once a night.',
  indoors: 'You can’t see the sky from in here. Step outside.',
  daylight: 'The stars aren’t out. Come back between dusk and dawn.',
  'too-low': 'It’s too close to the horizon to make out. Wait for it to climb higher.',
  'not-in-view': 'That isn’t the figure in the middle of your view. Check its shape on the chart and look again.',
};
