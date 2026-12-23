/**
 * berths — every jetty with a boat alongside: the village's own, and the
 * ones players build. Each is a `DockSite`, laid from terrain every peer
 * shares, so all a jetty needs on the wire is its saved placement.
 */
import { EARTH_RADIUS, type Vec3 } from '../earth';
import { getVillageDockSite, type DockSite } from './dockSite';

/** The village berth's id, and the prefix of a player-built one. */
export const VILLAGE_BERTH = 'dock';
export const BERTH_PREFIX = 'dock:';

export interface Berth {
  id: string;
  site: DockSite;
}

let built: Berth[] = [];
const listeners = new Set<() => void>();

export function berthIdFor(placementId: string): string {
  return `${BERTH_PREFIX}${placementId}`;
}

/** Replace the player-built berths. */
export function setBuiltBerths(next: Berth[]): void {
  if (next.length === built.length && next.every((b, i) => b.id === built[i].id && b.site === built[i].site)) return;
  built = next;
  for (const fn of listeners) fn();
}

export function subscribeBerths(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

export function builtBerths(): readonly Berth[] {
  return built;
}

/** Every berth, the village's first. */
export function listBerths(): Berth[] {
  const village = getVillageDockSite();
  return village ? [{ id: VILLAGE_BERTH, site: village }, ...built] : [...built];
}

export function berthById(id: string): Berth | undefined {
  return listBerths().find((b) => b.id === id);
}

/** The berth nearest `n` (Earth-local) whose middle lies within `withinM`. */
export function berthNear(n: Vec3, withinM: number): Berth | null {
  let best: Berth | null = null;
  let near = Math.cos(withinM / EARTH_RADIUS);
  for (const b of listBerths()) {
    const c = b.site.boatCenter;
    const d = n[0] * c[0] + n[1] * c[1] + n[2] * c[2];
    if (d >= near) { near = d; best = b; }
  }
  return best;
}
