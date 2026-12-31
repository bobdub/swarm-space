/**
 * lifeStore — the signed-in player's life triad on this device.
 *
 * Holds one `LifeState` per user in localStorage (`brain-life-v1:<userId>`),
 * so a reload keeps Health, Hunger, Stamina, the ghost phase and the
 * lifetime distance swum. Nothing here is written to the ledger. The member's
 * own other devices carry the same life on (`takeLife`); peers are only told whether the player is a ghost (room presence `ghost`).
 *
 * Time only passes while the Brain is open and visible (the scene's
 * `LifeMetricsDriver` calls `tickLife`), so Hunger counts active presence,
 * not wall-clock time away. The one exception is sleep aboard The Raven
 * (`passLife`), which mends Health out of view and so hungers there too.
 */
import { spendMaterials, materialTotals } from '@/lib/world/materials';
import { getHarvested, spendHarvested } from '@/lib/remix/harvestedInventory';
import {
  LIFE_MAX,
  applyDamage,
  eat,
  freshLife,
  joinLives,
  normalizeLife,
  stepLife,
  type DeathCause,
  type EatOutcome,
  type LifeChange,
  type LifeState,
  type LifeStepInput,
  type MealId,
} from './lifeMetrics';

const KEY_PREFIX = 'brain-life-v1:';
/** Longest gap one tick may cover (s): a frozen tab does not starve you. */
export const MAX_TICK_S = 2;
/** How often drift alone is written to storage (ms). */
const SAVE_EVERY_MS = 5_000;

type Listener = (s: LifeState) => void;
type DeathListener = (cause: DeathCause, s: LifeState) => void;

let userId: string | null = null;
let state: LifeState = freshLife();
let lastSavedAt = 0;
/** When living last went on here. */
let livedAt = -Infinity;
let swimmingNow = false;
let coldNow = false;
const listeners = new Set<Listener>();
const deathListeners = new Set<DeathListener>();
const rebirthListeners = new Set<Listener>();

function storageKey(id: string): string {
  return `${KEY_PREFIX}${id}`;
}

function read(id: string): LifeState {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(storageKey(id)) : null;
    return raw ? normalizeLife(JSON.parse(raw)) : freshLife();
  } catch {
    return freshLife();
  }
}

function save(force = false): void {
  if (!userId) return;
  const now = Date.now();
  if (!force && now - lastSavedAt < SAVE_EVERY_MS) return;
  lastSavedAt = now;
  try { localStorage.setItem(storageKey(userId), JSON.stringify(state)); } catch { /* storage full or blocked */ }
}

function notify(): void {
  for (const fn of listeners) { try { fn(state); } catch { /* listener error */ } }
}

function commit(change: LifeChange, forceSave = false): void {
  const wasGhost = state.ghost;
  state = change.state;
  save(forceSave || change.died !== null || wasGhost !== state.ghost);
  notify();
  if (change.died) for (const fn of deathListeners) { try { fn(change.died, state); } catch { /* listener error */ } }
  if (wasGhost && !state.ghost) for (const fn of rebirthListeners) { try { fn(state); } catch { /* listener error */ } }
}

/** Load (or switch to) a user's life. Safe to call repeatedly. */
export function bindLifeUser(id: string | null | undefined): LifeState {
  const next = id || null;
  if (next === userId) return state;
  if (userId) save(true);
  userId = next;
  state = next ? read(next) : freshLife();
  lastSavedAt = Date.now();
  notify();
  return state;
}

export function getLife(): LifeState {
  return state;
}

export function isGhost(): boolean {
  return state.ghost;
}

/** Was the body in deep water at the last tick? */
export function isSwimmingNow(): boolean {
  return swimmingNow;
}

/** Was the body out in Nivara's cold at the last tick? */
export function isColdNow(): boolean {
  return coldNow;
}

export function subscribeLife(fn: Listener): () => void {
  listeners.add(fn);
  try { fn(state); } catch { /* listener error */ }
  return () => { listeners.delete(fn); };
}

/** Health reached 0. The scene moves the body to the village. */
export function onLifeDeath(fn: DeathListener): () => void {
  deathListeners.add(fn);
  return () => { deathListeners.delete(fn); };
}

export function onLifeRebirth(fn: Listener): () => void {
  rebirthListeners.add(fn);
  return () => { rebirthListeners.delete(fn); };
}

/** Asleep through the night aboard The Raven: neither hunger nor anything else of living goes on. */
let resting = false;
export function setLifeResting(on: boolean): void { resting = on; }

/** One step of presence. `dt` is capped at MAX_TICK_S. */
export function tickLife(input: LifeStepInput): void {
  if (!userId || resting) return;
  const dt = Math.min(MAX_TICK_S, Math.max(0, input.dt));
  swimmingNow = input.swimming;
  coldNow = !!input.cold;
  livedAt = Date.now();
  commit(stepLife(state, { ...input, dt }));
}

/** Time on land that no frame was drawn for: asleep aboard The Raven in a page out of view. */
export function passLife(seconds: number): void {
  if (!userId || !(seconds > 0)) return;
  commit(stepLife(state, { dt: seconds, swimming: false, swimMetres: 0 }));
}

export function damageLife(amount: number, cause: DeathCause): LifeChange {
  const change = applyDamage(state, amount, cause);
  if (change.state !== state) commit(change, true);
  return change;
}

/** Health given back a little at a time (The Raven's life support). Not to a ghost, nor to anyone starving. */
export function mendLife(amount: number): void {
  if (!userId || state.ghost || state.hunger <= 0 || state.health >= LIFE_MAX || !(amount > 0)) return;
  commit({ state: { ...state, health: Math.min(LIFE_MAX, state.health + amount) }, died: null });
}

/** Bag key for a food id: `food` is the Food material, the rest are goods. */
export function heldFood(foodId: string): number {
  if (foodId === 'food') return Math.floor(materialTotals().food);
  return Math.floor(getHarvested(`good:${foodId}`));
}

export function spendFood(foodId: string, count = 1): boolean {
  if (foodId === 'food') return spendMaterials({ food: count });
  return spendHarvested([{ symbol: `good:${foodId}`, count }]);
}

export type EatFromBagResult = EatOutcome | 'none';

/**
 * Eat one item from the bag. The item is spent only when eating does
 * something (it fills Hunger or Health, or a ghost is reborn).
 */
export function eatFromBag(foodId: string): EatFromBagResult {
  if (heldFood(foodId) < 1) return 'none';
  const { state: next, outcome } = eat(state, foodId);
  if (outcome !== 'fed' && outcome !== 'reborn') return outcome;
  if (!spendFood(foodId)) return 'none';
  commit({ state: next, died: null }, true);
  return outcome;
}

/**
 * Eat a cooked meal that is served, not carried (The Raven's galley). It fills
 * Hunger or brings a ghost back like any other; a full player just enjoys it.
 */
export function eatServed(meal: MealId): EatOutcome {
  const { state: next, outcome } = eat(state, meal);
  if (outcome === 'fed' || outcome === 'reborn') commit({ state: next, died: null }, true);
  return outcome;
}

/** The life saved here for `id`, or null when there is none. */
export function savedLife(id: string): LifeState | null {
  if (id === userId) return state;
  try { return localStorage.getItem(storageKey(id)) ? read(id) : null; } catch { return null; }
}

/** How long after the last tick this device still counts as the one being played on (ms). */
const PLAYING_MS = 15_000;

/**
 * Go on with the life as it is on another device of the same account. While
 * someone is playing here this device's own goes on, unless they died there.
 */
export function takeLife(id: string, from: LifeState): void {
  const next = normalizeLife(from);
  if (id !== userId) {
    try { localStorage.setItem(storageKey(id), JSON.stringify(next)); } catch { /* storage full or blocked */ }
    return;
  }
  const playing = Date.now() - livedAt < PLAYING_MS;
  const joined = playing ? joinLives(state, next) : joinLives(next, state);
  // Dying or coming back there happens here too, with all that goes with it.
  commit({ state: joined, died: joined.ghost && !state.ghost ? 'elsewhere' : null }, true);
}

/** Persist now (unmount, tab hide). */
export function flushLife(): void {
  save(true);
}

export function _resetLifeForTest(): void {
  userId = null;
  state = freshLife();
  lastSavedAt = 0;
  livedAt = -Infinity;
  swimmingNow = false;
  coldNow = false;
  resting = false;
  listeners.clear();
  deathListeners.clear();
  rebirthListeners.clear();
}
