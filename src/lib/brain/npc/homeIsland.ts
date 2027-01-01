/**
 * homeIsland — the dry land the villagers can walk to from their village.
 *
 * Their routine never takes villagers into the water (only a dropped tool
 * does, `npcTravel.ts`), so their world is the island the village stands
 * on: every stretch of ground above mean sea level that joins up with the
 * village circle. It is found once by flooding out from the circle over a
 * grid of the baked terrain every peer shares, so every device agrees on
 * it. Mean sea level, not the live tide, so the edge never moves.
 *
 * Positions are metres on the shared village frame (`villageSite.ts`).
 */
import { EARTH_RADIUS, SHARED_VILLAGE_ISLAND_ANCHOR, getEarthLocalSiteFrame, type Vec3 } from '@/lib/brain/earth';
import { groundElevationAt } from '@/lib/brain/groundHeight';
import { isUnderRaven } from '@/lib/raven/ship/berth';
import { VILLAGE_CENTRE } from './villageSite';

/** Side of a square of the search grid (m). */
const CELL_M = 10;
/** The search never leaves this far from the village circle (m); the island is well inside it. */
const REACH_M = 600;
/** Lowest ground a stroll stops on (m above mean sea level): the upper beach, clear of any tide. */
const STROLL_GROUND_M = 1;
/** A stroll goes round the island through this many wedges. */
export const ISLAND_WEDGES = 12;

export interface IslandSpot { tx: number; tz: number }

/** Earth-local unit normal of a spot on the village frame. */
export function villageNormal(tx: number, tz: number): Vec3 {
  const f = getEarthLocalSiteFrame(SHARED_VILLAGE_ISLAND_ANCHOR);
  const at = (k: 0 | 1 | 2) => f.normal[k] * EARTH_RADIUS + f.right[k] * tx + f.forward[k] * tz;
  const v: Vec3 = [at(0), at(1), at(2)];
  const l = Math.hypot(v[0], v[1], v[2]);
  return [v[0] / l, v[1] / l, v[2] / l];
}

const elevation = (tx: number, tz: number) => groundElevationAt(villageNormal(tx, tz));
const cellOf = (m: number) => Math.round(m / CELL_M);

interface Island {
  /** `i:j` of every dry square joined to the village. */
  cells: Set<string>;
  /** Middles of the squares a stroll may stop on, by wedge round the island's middle. */
  wedges: IslandSpot[][];
}

let _island: Island | null = null;

function island(): Island {
  if (_island) return _island;
  const start: [number, number] = [cellOf(VILLAGE_CENTRE.tx), cellOf(VILLAGE_CENTRE.tz)];
  const cells = new Set<string>([start.join(':')]);
  const queue = [start];
  const reach = REACH_M / CELL_M;
  for (let q = 0; q < queue.length; q++) {
    const [i, j] = queue[q];
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const next: [number, number] = [i + di, j + dj];
      const key = next.join(':');
      if (cells.has(key) || Math.hypot(next[0] - start[0], next[1] - start[1]) > reach) continue;
      if (elevation(next[0] * CELL_M, next[1] * CELL_M) <= 0) continue;
      cells.add(key);
      queue.push(next);
    }
  }
  const mid = {
    tx: (queue.reduce((s, c) => s + c[0], 0) / queue.length) * CELL_M,
    tz: (queue.reduce((s, c) => s + c[1], 0) / queue.length) * CELL_M,
  };
  const wedges: IslandSpot[][] = Array.from({ length: ISLAND_WEDGES }, () => []);
  for (const [i, j] of queue) {
    const spot = { tx: i * CELL_M, tz: j * CELL_M };
    if (!strollable(spot)) continue;
    const turn = Math.atan2(spot.tz - mid.tz, spot.tx - mid.tx) / (Math.PI * 2) + 0.5;
    wedges[Math.floor(turn * ISLAND_WEDGES) % ISLAND_WEDGES].push(spot);
  }
  _island = { cells, wedges };
  return _island;
}

/** Ground a stroll may stop on: clear of the tide, and not under The Raven. */
export function strollable(p: IslandSpot): boolean {
  return elevation(p.tx, p.tz) >= STROLL_GROUND_M && !isUnderRaven(villageNormal(p.tx, p.tz));
}

/** Is this dry ground a villager can walk to from the village? */
export function onHomeIsland(tx: number, tz: number): boolean {
  if (elevation(tx, tz) <= 0) return false;
  const { cells } = island();
  const i = cellOf(tx);
  const j = cellOf(tz);
  // The water's edge cuts through squares whose middle is wet: look one square round.
  for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) if (cells.has(`${i + di}:${j + dj}`)) return true;
  return false;
}

/** A spot in one wedge of the island: `pick`, `dx` and `dz` in [0, 1) choose the square and the place in it. */
export function islandSpot(wedge: number, pick: number, dx: number, dz: number): IslandSpot {
  const { wedges } = island();
  const w = wedges[((wedge % ISLAND_WEDGES) + ISLAND_WEDGES) % ISLAND_WEDGES];
  const c = w[Math.floor(pick * w.length)] ?? VILLAGE_CENTRE;
  return { tx: c.tx + (dx - 0.5) * CELL_M, tz: c.tz + (dz - 0.5) * CELL_M };
}
