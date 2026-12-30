/**
 * deckSupport — walkable surfaces that stand above the sea: the village
 * jetty now, boat decks later.
 *
 * A deck is ground. `supportElevationAt` (groundHeight.ts) takes the
 * highest of the terrain, the swim level and any deck under the point, so
 * the physics floor, every avatar's feet and the camera guard all read the
 * same surface. Nothing here writes the field or moves a body.
 *
 * Decks are described in Earth-local coordinates (the frame that spins
 * with the planet), so a static deck never needs updating.
 *
 * A deck only holds you up when your feet are at its level or above
 * (within `DECK_STEP_UP`): a swimmer under the jetty stays in the water
 * instead of popping up through the planks. A deck can also have walls
 * (`confine`), such as a boat's rail and hull, applied by the physics
 * after each step the same way trees and builder walls push a walker out.
 */

import type { Vec3 } from '../earth';
import type { LandWorldId } from '../worldGround';

/** How far below a deck's top your feet can be and still step onto it (m). */
export const DECK_STEP_UP = 0.45;

export interface DeckSurface {
  id: string;
  /** The world it stands on, when that is not the Earth: directions are then in that world's frame and heights over its radius. */
  world?: LandWorldId;
  /** Elevation (m above sea level) of the walkable top at `localN`, or
   *  null when `localN` is not over this deck. `localN` is an Earth-local
   *  unit normal. */
  elevationAt(localN: Vec3): number | null;
  /** Solid rock with nothing beneath it. It then holds you whatever level
   *  your feet are at, and keeps the camera behind you above it, as the
   *  ground does: there is no room under it to be in. */
  solid?: boolean;
  /** Optional walls. Given a walker's Earth-local unit normal, feet
   *  elevation (m above sea level) and body radius (m), return the
   *  corrected unit normal when a wall pushes them, else null. */
  confine?(localN: Vec3, feet: number, radius: number): Vec3 | null;
  /** Optional room. How far (0..1) a camera may pull back from a walker at
   *  `from` towards `to` before a wall of this deck's room is in the way. */
  cameraReach?(from: Vec3, to: Vec3, feet: number): number;
  /** Optional small room, seen through your own eyes only. Is a walker at `from`
   *  in it? Once in (`held`), also until a camera at `back` would be clear of it. */
  closeUp?(from: Vec3, back: Vec3, feet: number, held: boolean): boolean;
}

const decks = new Map<string, DeckSurface>();
const isOn = (deck: DeckSurface, world: LandWorldId) => (deck.world ?? 'earth') === world;

export function registerDeckSurface(deck: DeckSurface): () => void {
  decks.set(deck.id, deck);
  return () => {
    if (decks.get(deck.id) === deck) decks.delete(deck.id);
  };
}

export function unregisterDeckSurface(id: string): void {
  decks.delete(id);
}

/**
 * Highest deck top over `localN` (m above sea level) that can hold feet at
 * `feet`, or −Infinity. With `feet` omitted every deck counts; the deck
 * `excludeId` (a boat asking what lies beside it) never does.
 */
export function deckElevationAt(localN: Vec3, feet?: number, excludeId?: string, world: LandWorldId = 'earth'): number {
  let best = -Infinity;
  for (const deck of decks.values()) {
    if (!isOn(deck, world) || (excludeId !== undefined && deck.id === excludeId)) continue;
    const h = deck.elevationAt(localN);
    if (h === null || h <= best) continue;
    if (feet !== undefined && !deck.solid && feet < h - DECK_STEP_UP) continue;
    best = h;
  }
  return best;
}

/** True when `localN` is over a registered deck (that can hold `feet`). */
export function isOverDeck(localN: Vec3, feet?: number): boolean {
  return deckElevationAt(localN, feet) > -Infinity;
}

/**
 * Apply every deck's walls to a walker. Returns the corrected Earth-local
 * unit normal, or null when no wall touched them.
 */
export function confineToDecks(localN: Vec3, feet: number, radius: number, world: LandWorldId = 'earth'): Vec3 | null {
  let n = localN;
  let moved = false;
  for (const deck of decks.values()) {
    if (!deck.confine || !isOn(deck, world)) continue;
    const next = deck.confine(n, feet, radius);
    if (next) { n = next; moved = true; }
  }
  return moved ? n : null;
}

/** How far (0..1) the camera may pull back from `from` towards `to`. */
export function deckCameraReach(from: Vec3, to: Vec3, feet: number, world: LandWorldId = 'earth'): number {
  let reach = 1;
  for (const deck of decks.values()) {
    if (deck.cameraReach && isOn(deck, world)) reach = Math.min(reach, deck.cameraReach(from, to, feet));
  }
  return reach;
}

/** Is the walker somewhere too small for a camera behind them? See `DeckSurface.closeUp`. */
export function deckCloseUp(from: Vec3, back: Vec3, feet: number, held: boolean, world: LandWorldId = 'earth'): boolean {
  for (const deck of decks.values()) {
    if (deck.closeUp && isOn(deck, world) && deck.closeUp(from, back, feet, held)) return true;
  }
  return false;
}

/** True when any deck on the Earth has walls (lets physics skip the pass). */
export function hasDeckWalls(): boolean {
  for (const deck of decks.values()) if (deck.confine && isOn(deck, 'earth')) return true;
  return false;
}

export function _resetDecksForTest(): void {
  decks.clear();
}

/**
 * A straight rectangular deck laid along the sphere: `start` is the
 * Earth-local unit normal at one end, `dir` the unit tangent it runs
 * along, `length` and `width` in metres, `top` the walkable elevation.
 * Distances are measured on the tangent plane at `start`, which is exact
 * to a few millimetres over a 100 m jetty on the 1700 m planet.
 */
export function straightDeck(opts: {
  id: string;
  start: Vec3;
  dir: Vec3;
  length: number;
  width: number;
  top: number;
  radius: number;
}): DeckSurface {
  const { start, dir, length, width, top, radius } = opts;
  // Across axis = start × dir (a unit tangent perpendicular to dir).
  const across: Vec3 = [
    start[1] * dir[2] - start[2] * dir[1],
    start[2] * dir[0] - start[0] * dir[2],
    start[0] * dir[1] - start[1] * dir[0],
  ];
  const halfW = width / 2;
  // Cheap reject: angular radius of the whole deck around its start.
  const reach = Math.hypot(length, halfW) / radius;
  const minDot = Math.cos(reach * 1.05 + 1e-6);
  return {
    id: opts.id,
    elevationAt(n: Vec3): number | null {
      const dot = n[0] * start[0] + n[1] * start[1] + n[2] * start[2];
      if (dot < minDot) return null;
      const dx = n[0] - start[0];
      const dy = n[1] - start[1];
      const dz = n[2] - start[2];
      const along = (dx * dir[0] + dy * dir[1] + dz * dir[2]) * radius;
      if (along < 0 || along > length) return null;
      const side = (dx * across[0] + dy * across[1] + dz * across[2]) * radius;
      if (Math.abs(side) > halfW) return null;
      return top;
    },
  };
}
