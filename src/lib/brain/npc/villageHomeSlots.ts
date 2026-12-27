/**
 * villageHomeSlots — where each villager's home stands: one plot each.
 *
 * Homes stand in two rings round the village circle, on the village's own
 * ground (`villageSite.ts`), doors to the middle, with a lane left open to
 * the west and the east. Which plot a villager prefers is a
 * pure function of its name, so every device agrees:
 *   - the eight starters (`seedCommunity`) take plots first, each from a
 *     hashed preference, in roster order, so no two share one;
 *   - a child (`<A><B>-<base-36 birth hour>`) prefers a remaining plot by
 *     its birth hour, offset by its parents' initials, so children of one
 *     pair rarely want the same one;
 *   - any other name prefers a remaining plot by hash.
 * Two villagers never share a plot: a child born while its preferred one is
 * taken steps on to the next free plot (`pickPlot`) and keeps it for life,
 * so its house stays put when a neighbour's falls free. The shared roster
 * (`villageRoster.ts`) decides that at its birth, the same on every device. With the starters' plots kept for them, there is
 * still one for every other villager there can be (`NPC_CAP`).
 * The returned spot is the villager's door step; the hut stands
 * HUT_SETBACK_M further out (`villageHomes.ts`).
 */
import { hash01 } from './npcIdentity';
import { GARDEN_GATE, GARDEN_STAND, HUT_SETBACK_M } from './villageHomeShape';
import { VILLAGE_CENTRE, outwardFrom } from './villageSite';
import { INITIAL_NPCS } from './seedCommunity';

export { HUT_SETBACK_M };

/** Door-step rings (m from the village circle) and evenly spaced plots on each. */
const RINGS: ReadonlyArray<{ r: number; n: number }> = [
  { r: 18, n: 12 },
  { r: 30, n: 22 },
];

export interface HomePlot {
  /** Door step (the villager's home spot). */
  tx: number;
  tz: number;
}

let _plots: HomePlot[] | null = null;

/** Every plot, in a fixed order. */
export function homePlots(): HomePlot[] {
  if (_plots) return _plots;
  _plots = RINGS.flatMap(({ r, n }) => Array.from({ length: n }, (_, i) => {
    // Half a step round, so due east and due west fall between two homes.
    const a = ((i + 0.5) / n) * Math.PI * 2;
    return { tx: VILLAGE_CENTRE.tx + Math.cos(a) * r, tz: VILLAGE_CENTRE.tz + Math.sin(a) * r };
  }));
  return _plots;
}

let _starterPlots: Map<string, number> | null = null;

function starterPlots(): Map<string, number> {
  if (_starterPlots) return _starterPlots;
  const n = homePlots().length;
  const taken = new Set<number>();
  const map = new Map<string, number>();
  for (const spec of INITIAL_NPCS) {
    let i = Math.floor(hash01(`${spec.name}:home`) * n);
    while (taken.has(i)) i = (i + 1) % n;
    taken.add(i);
    map.set(spec.name, i);
  }
  _starterPlots = map;
  return map;
}

const CHILD_NAME = /^[^-]+-([0-9a-z]+)$/;

/** Plots of the villagers living here now, by name. */
const _settled = new Map<string, number>();

/** Plot kept for the starter called `name`. */
export function starterPlot(name: string): number {
  return starterPlots().get(name)!;
}

/**
 * The plot for a villager who isn't a starter: the one it prefers, else the
 * next that is neither in `taken` nor kept for a starter, alive or not.
 */
export function pickPlot(name: string, taken: ReadonlySet<number>): number {
  const kept = new Set([...starterPlots().values(), ...taken]);
  const n = homePlots().length;
  let i = preferredPlot(name);
  for (let k = 0; k < n && kept.has(i); k++) i = (i + 1) % n;
  return i;
}

/**
 * Settle a villager joining the village on its plot: the one the shared
 * roster gave it (`given`), else the one it prefers, else the next free one.
 */
export function settleHome(name: string, given?: number): number {
  const has = _settled.get(name);
  if (has !== undefined) return has;
  const taken = new Set(_settled.values());
  const starters = starterPlots();
  const free = given !== undefined && homePlots()[given] && !taken.has(given) && ![...starters.values()].includes(given);
  const i = starters.get(name) ?? (free ? given : pickPlot(name, taken));
  _settled.set(name, i);
  return i;
}

/** Free the plot of a villager that died or left. */
export function vacateHome(name: string): void {
  _settled.delete(name);
}

/** Index into `homePlots()` of the villager's plot. */
export function homePlotIndex(name: string): number {
  return _settled.get(name) ?? preferredPlot(name);
}

function preferredPlot(name: string): number {
  const starters = starterPlots();
  const own = starters.get(name);
  if (own !== undefined) return own;
  const taken = new Set(starters.values());
  const free: number[] = [];
  for (let i = 0; i < homePlots().length; i++) if (!taken.has(i)) free.push(i);
  const m = CHILD_NAME.exec(name);
  const hour = m ? parseInt(m[1], 36) : NaN;
  // Same-hour children of different parents (`AB-<h>`, `CB-<h>`) are
  // spread by their parents' initials, so they rarely share a plot.
  const k = Number.isFinite(hour)
    ? hour + Math.floor(hash01(`${name.split('-')[0]}:home`) * free.length)
    : Math.floor(hash01(`${name}:home`) * 0x7fffffff);
  return free[((k % free.length) + free.length) % free.length];
}

/** Hut centres of every plot (other layouts keep clear of them). */
export function homeHutSpots(): Array<{ x: number; z: number }> {
  return homePlots().map((p) => {
    const { ux, uz } = outwardFrom(p);
    return { x: p.tx + ux * HUT_SETBACK_M, z: p.tz + uz * HUT_SETBACK_M };
  });
}

/** Which side of its home (+1 / −1) `name` steps into its garden from. */
export function gardenSide(name: string): 1 | -1 {
  return hash01(`${name}:garden`) < 0.5 ? -1 : 1;
}

/** Where `name` tends the vegetables behind its home, and the end of the bed it steps in by. */
export function gardenSpot(name: string): { stand: HomePlot; gate: HomePlot } {
  const p = homePlot(name);
  const { ux, uz } = outwardFrom(p);
  const at = ({ r, angle }: { r: number; angle: number }): HomePlot => {
    // The hut's own frame: x to the side, z out through the door.
    const x = Math.sin(angle) * r * gardenSide(name);
    const z = Math.cos(angle) * r - HUT_SETBACK_M;
    return { tx: p.tx - uz * x - ux * z, tz: p.tz + ux * x - uz * z };
  };
  return { stand: at(GARDEN_STAND), gate: at(GARDEN_GATE) };
}

/** Where `name` digs clay and dirt: in front of its hut, on the side away from its garden gate. */
export function digSpot(name: string): HomePlot {
  const p = homePlot(name);
  const { ux, uz } = outwardFrom(p);
  const side = -gardenSide(name);
  return { tx: p.tx - uz * 2.6 * side, tz: p.tz + ux * 2.6 * side };
}

/** The villager's home spot (door step). */
export function homePlot(name: string): HomePlot {
  return homePlots()[homePlotIndex(name)];
}
