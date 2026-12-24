/**
 * ═══════════════════════════════════════════════════════════════════════
 * CARVED CELLS STORE — persistent record of every dug cell on the planet
 * ═══════════════════════════════════════════════════════════════════════
 *
 * Digging is resolved by the SINGLE sculpting predicate
 * (`applyImpact` in `src/lib/brain/sculpting.ts`). This module only
 * remembers the *result*: for a quantised surface cell, how deep the
 * hole currently is and which Earth shell its floor sits in.
 *
 * INVARIANT — no renderer, no physics, no field access here. Pure state
 * plus a throttled write-behind so the browser is never blocked.
 */

import { EARTH_RADIUS, type Vec3 } from '@/lib/brain/earth';
import { DIG_CELL_M, PIT_RADIUS_M } from '@/lib/world/pitSize';
import { DIG_MAX_DEPTH_M, cutDepth, depthFromPlanetScale, shellAtDepth } from '@/lib/world/digStrata';

export { DIG_CELL_M, PIT_RADIUS_M, DIG_MAX_DEPTH_M, shellAtDepth };
/** Depth removed by one successful cut (m). */
export const DIG_STEP_M = 3.4;

export interface CarvedCell {
  /** Quantised cell key (stable across sessions and peers). */
  cellKey: string;
  /** Earth-LOCAL unit normal at the cell centre (spin-invariant). */
  normal: Vec3;
  /** Depth of the pit below the local ground surface (m). */
  depth: number;
  /** Shell id at the current pit floor. */
  shellId: string;
  /** Last mutation time (ms). */
  updatedAt: number;
  /** Whose land it is on, once it has been shared (`sharedPits.ts`). */
  ownerId?: string;
  /** Dirt put back into the pit since it was last dug. */
  filledDirt?: number;
  /** When the pit began grassing over (ms); set once enough Dirt went in. */
  grassFrom?: number;
  /** Pit depth (m) at `grassFrom`. */
  grassDepth?: number;
  /** How fast the floor rises while grassing over (m per ms). */
  grassRate?: number;
}

/** Depth one Dirt fills back in (m): the same as one dig step takes out. */
export const FILL_STEP_M = DIG_STEP_M;
/** Dirt a pit needs put back in before it starts grassing over by itself. */
export const DIRT_TO_GRASS_OVER = 3;
/** About how long a filled pit takes to grass over completely (ms). */
export const GRASS_OVER_MS = 60 * 60 * 1000;
/** The slowest a pit grasses over: one dig step every ten minutes. */
const MIN_GRASS_RATE = DIG_STEP_M / (10 * 60 * 1000);
/** A pit shallower than this is level ground again. */
export const CLOSED_EPS_M = 0.05;

const STORAGE_KEY = 'brain.carvedCells.v2';
/** Holes from when the layers had the planet's own thickness. */
const PLANET_SCALE_KEY = 'brain.carvedCells.v1';
const WRITE_THROTTLE_MS = 2500;

const cells = new Map<string, CarvedCell>();
const listeners = new Set<() => void>();
let hydrated = false;
let writeTimer: ReturnType<typeof setTimeout> | null = null;

// ────────────────────────────────────────────────────────────────────────
//  Cell quantisation — spherical bins of ~DIG_CELL_M arc length.
// ────────────────────────────────────────────────────────────────────────

const D_THETA = DIG_CELL_M / EARTH_RADIUS;

export function digCellKeyFor(localNormal: Vec3): string {
  const n = normalise(localNormal);
  const theta = Math.acos(Math.max(-1, Math.min(1, n[1])));
  const phi = Math.atan2(n[2], n[0]);
  const i = Math.round(theta / D_THETA);
  const ring = Math.max(1e-6, Math.sin(Math.max(1e-4, i * D_THETA)));
  const j = Math.round((phi * ring) / D_THETA);
  return `${i}:${j}`;
}

export function digCellNormal(cellKey: string): Vec3 {
  const [is, js] = cellKey.split(':');
  const i = Number(is);
  const j = Number(js);
  const theta = Math.max(1e-4, i * D_THETA);
  const ring = Math.max(1e-6, Math.sin(theta));
  const phi = (j * D_THETA) / ring;
  return [
    Math.sin(theta) * Math.cos(phi),
    Math.cos(theta),
    Math.sin(theta) * Math.sin(phi),
  ];
}

function normalise(v: Vec3): Vec3 {
  const len = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / len, v[1] / len, v[2] / len];
}

// ────────────────────────────────────────────────────────────────────────
//  Public state API
// ────────────────────────────────────────────────────────────────────────

export function hydrateCarvedCells(): void {
  if (hydrated) return;
  hydrated = true;
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    const raw = saved ?? localStorage.getItem(PLANET_SCALE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as CarvedCell[];
    if (!Array.isArray(parsed)) return;
    for (const c of parsed) {
      if (!c || typeof c.cellKey !== 'string') continue;
      if (!Number.isFinite(c.depth)) continue;
      cells.set(c.cellKey, saved === null ? fromPlanetScale(c) : c);
    }
    if (saved === null) scheduleWrite();
    // Pits kept grassing over while the browser was closed.
    settleCarvedCells();
    notify();
  } catch (err) {
    console.warn('[carvedCells] hydrate failed', err);
  }
}

function fromPlanetScale(c: CarvedCell): CarvedCell {
  const now = Date.now();
  const depth = depthFromPlanetScale(liveDepth(c, now));
  const grassing = isGrassingOver(c);
  return {
    ...c,
    depth,
    shellId: floorShellId(depth, c.filledDirt ?? 0, grassing),
    ...(grassing ? { grassFrom: now, grassDepth: depth } : null),
  };
}

export function listCarvedCells(): CarvedCell[] {
  return Array.from(cells.values());
}

export function getCarvedDepth(cellKey: string, now: number = Date.now()): number {
  const c = cells.get(cellKey);
  return c ? liveDepth(c, now) : 0;
}

export function getCarvedCell(cellKey: string): CarvedCell | undefined {
  return cells.get(cellKey);
}

/** True while a pit is grassing over by itself. */
export function isGrassingOver(cell: CarvedCell): boolean {
  return Number.isFinite(cell.grassFrom) && Number.isFinite(cell.grassDepth) && Number.isFinite(cell.grassRate);
}

/**
 * How deep a pit is at `now`. A grassing pit is a pure function of when it
 * started, how deep it was then and its rate, so a closed browser catches
 * up on reload with nothing ticking in the background.
 */
export function liveDepth(cell: CarvedCell, now: number = Date.now()): number {
  if (!isGrassingOver(cell)) return cell.depth;
  const elapsed = Math.max(0, now - (cell.grassFrom as number));
  return Math.max(0, (cell.grassDepth as number) - elapsed * (cell.grassRate as number));
}

/** Floor colour of a pit: sprouting grass, fill dirt, or the shell dug to. */
function floorShellId(depth: number, filledDirt: number, grassing: boolean): string {
  if (grassing) return 'grass';
  if (filledDirt > 0) return 'dirt';
  return shellAtDepth(depth)?.id ?? 'unknown';
}

/**
 * Deepen a cell by one dig step. Returns the updated record, or null when
 * the pit already bottomed out at `DIG_MAX_DEPTH_M`.
 */
export function carveCell(
  localNormal: Vec3,
  step: number = DIG_STEP_M,
  cellKey: string = digCellKeyFor(localNormal),
): CarvedCell | null {
  const prev = cells.get(cellKey);
  // Digging into a pit undoes any filling: it stops grassing over and the
  // Dirt count starts again.
  const before = prev ? liveDepth(prev) : 0;
  if (before >= DIG_MAX_DEPTH_M) return null;
  const depth = cutDepth(before, Math.max(0.1, step));
  const shell = shellAtDepth(depth);
  const next: CarvedCell = {
    cellKey,
    normal: prev?.normal ?? normalise(localNormal),
    depth,
    shellId: shell?.id ?? 'unknown',
    updatedAt: Date.now(),
    ownerId: prev?.ownerId,
  };
  cells.set(cellKey, next);
  notify();
  scheduleWrite();
  return next;
}

export interface FillResult {
  /** The pit after filling, or null when it is level ground again. */
  cell: CarvedCell | null;
  /** Dirt put into this pit so far (counting this one). */
  filledDirt: number;
  /** True when this Dirt is the one that started it grassing over. */
  startedGrassing: boolean;
}

/**
 * Put one Dirt back into a pit: the floor rises one step. Once
 * `DIRT_TO_GRASS_OVER` Dirt has gone in, the pit starts grassing over by
 * itself and closes in about `GRASS_OVER_MS`. Returns null when there is no
 * pit at this cell. Spending the Dirt is the caller's job.
 */
export function fillCell(cellKey: string, now: number = Date.now()): FillResult | null {
  const prev = cells.get(cellKey);
  if (!prev) return null;
  const before = liveDepth(prev, now);
  if (before <= CLOSED_EPS_M) {
    cells.delete(cellKey);
    notify();
    scheduleWrite();
    return null;
  }
  const filledDirt = (prev.filledDirt ?? 0) + 1;
  const depth = before - FILL_STEP_M;
  if (depth <= CLOSED_EPS_M) {
    cells.delete(cellKey);
    notify();
    scheduleWrite();
    return { cell: null, filledDirt, startedGrassing: false };
  }
  const wasGrassing = isGrassingOver(prev);
  const grassing = wasGrassing || filledDirt >= DIRT_TO_GRASS_OVER;
  const next: CarvedCell = {
    cellKey,
    normal: prev.normal,
    depth,
    shellId: floorShellId(depth, filledDirt, grassing),
    updatedAt: now,
    ownerId: prev.ownerId,
    filledDirt,
  };
  if (grassing) {
    next.grassFrom = now;
    next.grassDepth = depth;
    // Keep the pace a pit started with, so more Dirt only ever speeds it up.
    next.grassRate = wasGrassing
      ? (prev.grassRate as number)
      : Math.max(MIN_GRASS_RATE, depth / GRASS_OVER_MS);
  }
  cells.set(cellKey, next);
  notify();
  scheduleWrite();
  return { cell: next, filledDirt, startedGrassing: grassing && !wasGrassing };
}

/**
 * Bring grassing pits up to date: write their live depth back and drop the
 * ones that have closed. Cheap; the renderer calls it every few seconds.
 * Returns true when anything changed.
 */
export function settleCarvedCells(now: number = Date.now()): boolean {
  let changed = false;
  for (const [key, c] of cells) {
    if (!isGrassingOver(c)) continue;
    const depth = liveDepth(c, now);
    if (depth <= CLOSED_EPS_M) {
      cells.delete(key);
      changed = true;
      continue;
    }
    if (Math.abs(depth - c.depth) < 0.01) continue;
    cells.set(key, { ...c, depth });
    changed = true;
  }
  if (changed && hydrated) {
    notify();
    scheduleWrite();
  }
  return changed;
}

/** The open pit whose mouth is over an Earth-local direction, or null. */
export function pitAt(localNormal: Vec3): CarvedCell | null {
  if (cells.size === 0) return null;
  const n = normalise(localNormal);
  for (const c of cells.values()) {
    const d = Math.hypot(n[0] - c.normal[0], n[1] - c.normal[1], n[2] - c.normal[2]) * EARTH_RADIUS;
    if (d < PIT_RADIUS_M) return { ...c, depth: liveDepth(c) };
  }
  return null;
}

/** The saved pits as the walker's physics reads them. */
export const carvedPits = {
  at: (localNormal: Vec3) => pitAt(localNormal),
  get: (cellKey: string) => {
    const c = cells.get(cellKey);
    return c ? { cellKey, normal: c.normal, depth: liveDepth(c) } : null;
  },
};

/** Swap in a whole new set of pits (the sweep that tidies them up). */
export function replaceCarvedCells(next: CarvedCell[]): void {
  cells.clear();
  for (const c of next) cells.set(c.cellKey, c);
  notify();
  scheduleWrite();
}

/** Put shared holes in and take shared ones out, in one go (`sharedPits.ts`). */
export function applySharedCells(put: CarvedCell[], drop: string[]): void {
  if (put.length === 0 && drop.length === 0) return;
  for (const c of put) cells.set(c.cellKey, { ...c, shellId: floorShellId(c.depth, c.filledDirt ?? 0, isGrassingOver(c)) });
  for (const key of drop) cells.delete(key);
  notify();
  scheduleWrite();
}

export function subscribeCarvedCells(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

export function _resetCarvedCellsForTest(): void {
  cells.clear();
  hydrated = false;
  if (writeTimer) { clearTimeout(writeTimer); writeTimer = null; }
}

function notify(): void {
  for (const fn of listeners) {
    try { fn(); } catch (err) { console.warn('[carvedCells] listener', err); }
  }
}

function scheduleWrite(): void {
  if (writeTimer) return;
  writeTimer = setTimeout(() => {
    writeTimer = null;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(listCarvedCells()));
    } catch (err) {
      console.warn('[carvedCells] persist failed', err);
    }
  }, WRITE_THROTTLE_MS);
}
