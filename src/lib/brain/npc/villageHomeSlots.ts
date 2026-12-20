/**
 * villageHomeSlots — where each villager's home stands, from its name.
 *
 * Homes stand together in a quarter on the east meadow of the village
 * island: four arcs of plots facing the village circle, well away from
 * the bar, the shared workshop, the springs, woods and game, and the
 * starter biome's trees, boulders, hive and pond. Plots are a pure
 * function of fixed layouts, so every device agrees:
 *   - the eight starters (`seedCommunity`) take plots first, each from a
 *     hashed preference, in roster order, so no two share one;
 *   - a child (`<A><B>-<base-36 birth hour>`) takes a remaining plot by
 *     its birth hour, offset by its parents' initials, so children of one
 *     pair never share one and same-hour children of different pairs
 *     rarely do;
 *   - any other name takes a remaining plot by hash.
 * The returned spot is the villager's door step; the hut stands
 * HUT_SETBACK_M further out (`villageHomes.ts`).
 */
import { SHARED_VILLAGE_ISLAND_ANCHOR } from '@/lib/brain/earth';
import { listClusterSites } from '@/lib/world/baseResources';
import { defaultBiomeLayout } from '@/lib/brain/nature/biomeLayout';
import { hash01 } from './npcIdentity';
import { workshopSite } from './villageCraftYard';
import { HUT_ROOF_R, HUT_SETBACK_M } from './villageHomeShape';
import { BAR_FORWARD_M, BAR_HALF_D_M, BAR_HALF_W_M, BAR_RIGHT_M } from '@/lib/brain/barSite';
import { INITIAL_NPCS } from './seedCommunity';

export { HUT_SETBACK_M };

/**
 * Door-step arcs (m from the village centre) and plots on each. Every
 * arc spans ±QUARTER_HALF_ANGLE about due east (+tx).
 */
const RINGS: ReadonlyArray<{ r: number; n: number }> = [
  { r: 34, n: 5 },
  { r: 44, n: 6 },
  { r: 54, n: 7 },
  { r: 64, n: 9 },
];
/** Half-width of the quarter, as an angle either side of due east. */
const QUARTER_HALF_ANGLE = (38 * Math.PI) / 180;
/** Clearance from a hut's centre to a resource site, tree or boulder (m). */
const CLEAR_M = HUT_ROOF_R + 1.2;
/** Clearance from a hut's centre to the workshop's centre (m). */
const YARD_CLEAR_M = HUT_ROOF_R + 5;
/** Clearance from a hut's centre to the hive (m). */
const HIVE_CLEAR_M = HUT_ROOF_R + 1.5;
/** Clearance from a hut's eaves to the pond's edge (m). */
const POND_CLEAR_M = HUT_ROOF_R + 2;
/** Open ground kept between a hut's centre and the bar's walls (m). */
const BAR_CLEAR_M = 12;

export interface HomePlot {
  /** Door step (the villager's home spot). */
  tx: number;
  tz: number;
}

let _plots: HomePlot[] | null = null;

/** Every usable plot, in a fixed order. */
export function homePlots(): HomePlot[] {
  if (_plots) return _plots;
  const biome = defaultBiomeLayout(SHARED_VILLAGE_ISLAND_ANCHOR);
  const blockers = [
    ...listClusterSites().map((s) => ({ x: s.tx, z: s.tz })),
    ...biome.trees,
    ...biome.stoneSpots,
  ];
  const out: HomePlot[] = [];
  const yard = workshopSite();
  for (const ring of RINGS) {
    for (let i = 0; i < ring.n; i++) {
      const a = -QUARTER_HALF_ANGLE + (i / (ring.n - 1)) * QUARTER_HALF_ANGLE * 2;
      const ux = Math.cos(a);
      const uz = Math.sin(a);
      const hx = ux * (ring.r + HUT_SETBACK_M);
      const hz = uz * (ring.r + HUT_SETBACK_M);
      if (blockers.some((b) => Math.hypot(b.x - hx, b.z - hz) < CLEAR_M)) continue;
      if (Math.hypot(biome.hive.x - hx, biome.hive.z - hz) < HIVE_CLEAR_M) continue;
      if (Math.hypot(yard.tx - hx, yard.tz - hz) < YARD_CLEAR_M) continue;
      if (Math.hypot(biome.pond.x - hx, biome.pond.z - hz) < biome.pond.r + POND_CLEAR_M) continue;
      // The bar is the village's boundary: no home stands beside it.
      if (Math.abs(hx - BAR_RIGHT_M) < BAR_HALF_W_M + BAR_CLEAR_M
        && Math.abs(hz - BAR_FORWARD_M) < BAR_HALF_D_M + BAR_CLEAR_M) continue;
      out.push({ tx: ux * ring.r, tz: uz * ring.r });
    }
  }
  _plots = out;
  return out;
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

/** Index into `homePlots()` of the villager's plot. */
export function homePlotIndex(name: string): number {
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
    const r = Math.hypot(p.tx, p.tz) || 1;
    return { x: p.tx * (1 + HUT_SETBACK_M / r), z: p.tz * (1 + HUT_SETBACK_M / r) };
  });
}

/** Where `name` digs clay and dirt: beside its hut, opposite its garden. */
export function digSpot(name: string): HomePlot {
  const p = homePlot(name);
  const r = Math.hypot(p.tx, p.tz) || 1;
  const side = hash01(`${name}:garden`) < 0.5 ? 1 : -1;
  return { tx: p.tx + (-p.tz / r) * 2.6 * side, tz: p.tz + (p.tx / r) * 2.6 * side };
}

/** The villager's home spot (door step). */
export function homePlot(name: string): HomePlot {
  return homePlots()[homePlotIndex(name)];
}
