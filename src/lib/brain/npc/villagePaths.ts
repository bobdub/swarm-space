/**
 * villagePaths — how a villager gets from one spot to the next without
 * walking through a wall.
 *
 * The routine (`villageSchedule.ts`) names two spots; this turns the
 * straight line between them into a short polyline that bends round
 * every home, the shared workshop, the village's Trading Stand, the bar, the pond and The
 * Raven's berth. The obstacles are
 * fixed layouts (every home plot, built on or not), so the route is a
 * pure function of its two ends and every device walks the same one.
 */
import { BAR_FORWARD_M, BAR_HALF_D_M, BAR_HALF_W_M, BAR_RIGHT_M } from '@/lib/brain/barSite';
import { POND_CENTRE, POND_RIM_M } from '@/lib/brain/nature/pond';
import { EARTH_RADIUS, SHARED_VILLAGE_ISLAND_ANCHOR, getEarthLocalSiteFrame } from '@/lib/brain/earth';
import { ravenFootprintCircles } from '@/lib/raven/ship/berth';
import { homeHutSpots } from './villageHomeSlots';
import { HUT_R } from './villageHomeShape';
import { WORKSHOP_CLEAR_M, workshopSite } from './villageCraftYard';
import { VILLAGE_STAND_CLEAR_M, VILLAGE_STAND_SITE } from './villageStandSite';

/** `up` is the height over the ground there (m), 0 when left out. */
export interface PathPoint { tx: number; tz: number; up?: number }
export interface PathObstacle { x: number; z: number; r: number }

/** A villager's own half-width (m), kept between it and a wall. */
const BODY_M = 0.45;
/** How far outside an obstacle's edge a detour passes, as a share of its radius. */
const DETOUR = 1.2;
/** Detours a single leg may be split into, at most 2^depth. */
const MAX_DEPTH = 6;

/** The bar's footprint is covered by a grid of circles this many across and deep. */
const BAR_GRID = { w: 4, d: 3 };

/**
 * The bar as a grid of circles that together cover its whole footprint.
 * Small circles hug the walls, so a spot just outside the bar (grass by
 * its wall) is not mistaken for a spot inside it.
 */
function barObstacles(): PathObstacle[] {
  const cw = (BAR_HALF_W_M * 2) / BAR_GRID.w;
  const cd = (BAR_HALF_D_M * 2) / BAR_GRID.d;
  const r = Math.hypot(cw / 2, cd / 2) + BODY_M;
  // One circle round the whole bar turns a passing walker well clear of it;
  // the small ones take over for a walk that starts or ends close by.
  const out: PathObstacle[] = [{ x: BAR_RIGHT_M, z: BAR_FORWARD_M, r: Math.hypot(BAR_HALF_W_M, BAR_HALF_D_M) + BODY_M }];
  for (let i = 0; i < BAR_GRID.w; i++) {
    for (let j = 0; j < BAR_GRID.d; j++) {
      out.push({ x: BAR_RIGHT_M - BAR_HALF_W_M + (i + 0.5) * cw, z: BAR_FORWARD_M - BAR_HALF_D_M + (j + 0.5) * cd, r });
    }
  }
  return out;
}

/**
 * A standing spot moved out of the bar: a boulder or grass tuft that
 * touches its wall is worked from outside, never from inside the room.
 */
export function outsideBar(p: PathPoint): PathPoint {
  const dx = p.tx - BAR_RIGHT_M;
  const dz = p.tz - BAR_FORWARD_M;
  const px = BAR_HALF_W_M + BODY_M - Math.abs(dx);
  const pz = BAR_HALF_D_M + BODY_M - Math.abs(dz);
  if (px <= 0 || pz <= 0) return p;
  // Out through the nearer wall.
  return px < pz
    ? { tx: p.tx + Math.sign(dx || 1) * px, tz: p.tz }
    : { tx: p.tx, tz: p.tz + Math.sign(dz || 1) * pz };
}

/** Where The Raven stands when she is home, whether or not she is. */
function ravenObstacles(): PathObstacle[] {
  const f = getEarthLocalSiteFrame(SHARED_VILLAGE_ISLAND_ANCHOR);
  const dot = (a: readonly number[], b: readonly number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  return ravenFootprintCircles().map(({ n, r }) => {
    const k = EARTH_RADIUS / dot(n, f.normal);
    return { x: dot(n, f.right) * k, z: dot(n, f.forward) * k, r: r + BODY_M };
  });
}

let _obstacles: PathObstacle[] | null = null;

/** Everything a walking villager keeps clear of. */
export function villageObstacles(): PathObstacle[] {
  if (_obstacles) return _obstacles;
  const w = workshopSite();
  _obstacles = [
    ...homeHutSpots().map((h) => ({ x: h.x, z: h.z, r: HUT_R + BODY_M })),
    { x: w.tx, z: w.tz, r: WORKSHOP_CLEAR_M },
    { x: VILLAGE_STAND_SITE.tx, z: VILLAGE_STAND_SITE.tz, r: VILLAGE_STAND_CLEAR_M },
    { x: POND_CENTRE.right, z: POND_CENTRE.forward, r: POND_RIM_M },
    ...barObstacles(),
    ...ravenObstacles(),
  ];
  return _obstacles;
}

/** Is this spot in the open: outside every home, the workshop, the pond, the bar and The Raven's berth? */
export function isClear(p: PathPoint): boolean {
  return !villageObstacles().some((o) => inside(p, o));
}

const inside = (p: PathPoint, o: PathObstacle) => Math.hypot(p.tx - o.x, p.tz - o.z) < o.r;

/** First obstacle the leg a → b cuts through, with the nearest point of the leg to its centre. */
function firstHit(a: PathPoint, b: PathPoint, obstacles: readonly PathObstacle[]): { o: PathObstacle; px: number; pz: number } | null {
  const dx = b.tx - a.tx;
  const dz = b.tz - a.tz;
  const len2 = dx * dx + dz * dz;
  if (len2 < 1e-9) return null;
  let best: { o: PathObstacle; px: number; pz: number } | null = null;
  let bestT = Infinity;
  // An obstacle standing within a larger one counts as the larger one.
  const within = (o: PathObstacle, big: PathObstacle) => big.r > o.r && Math.hypot(o.x - big.x, o.z - big.z) < big.r;
  for (const o of obstacles) {
    // An obstacle one end stands in (its own home, the bench) is entered on purpose.
    if (inside(a, o) || inside(b, o)) continue;
    const t = Math.min(1, Math.max(0, ((o.x - a.tx) * dx + (o.z - a.tz) * dz) / len2));
    const px = a.tx + dx * t;
    const pz = a.tz + dz * t;
    if (Math.hypot(px - o.x, pz - o.z) >= o.r - 1e-6) continue;
    if (best ? within(best.o, o) || (t < bestT && !within(o, best.o)) : true) { bestT = t; best = { o, px, pz }; }
  }
  return best;
}

function route(a: PathPoint, b: PathPoint, obstacles: readonly PathObstacle[], depth: number): PathPoint[] {
  const hit = depth > 0 ? firstHit(a, b, obstacles) : null;
  if (!hit) return [b];
  let nx = hit.px - hit.o.x;
  let nz = hit.pz - hit.o.z;
  let n = Math.hypot(nx, nz);
  if (n < 1e-6) {
    // Dead centre: step off to the leg's left.
    nx = -(b.tz - a.tz);
    nz = b.tx - a.tx;
    n = Math.hypot(nx, nz) || 1;
  }
  const w = { tx: hit.o.x + (nx / n) * hit.o.r * DETOUR, tz: hit.o.z + (nz / n) * hit.o.r * DETOUR };
  return [...route(a, w, obstacles, depth - 1), ...route(w, b, obstacles, depth - 1)];
}

/**
 * The points a villager walks through after `from`, ending on `to`,
 * bending round every obstacle neither end stands in.
 */
export function routeAround(from: PathPoint, to: PathPoint, obstacles: readonly PathObstacle[] = villageObstacles()): PathPoint[] {
  return route(from, to, obstacles, MAX_DEPTH);
}

/** A walker's next position, `step` metres on toward `to`, going round whatever stands between. */
export function stepToward(from: PathPoint, to: PathPoint, step: number): PathPoint {
  const at = alongPath(from, routeAround(from, to), step);
  return { tx: at.tx, tz: at.tz };
}

/** Where a walker is after `metres` along `from` → `points`, and the whole length. */
export function alongPath(from: PathPoint, points: readonly PathPoint[], metres: number): { tx: number; tz: number; up: number; length: number } {
  let length = 0;
  let prev = from;
  let at: PathPoint | null = null;
  for (const p of points) {
    const seg = Math.hypot(p.tx - prev.tx, p.tz - prev.tz);
    if (at === null && metres <= length + seg) {
      const f = seg > 0 ? Math.max(0, metres - length) / seg : 1;
      at = { tx: prev.tx + (p.tx - prev.tx) * f, tz: prev.tz + (p.tz - prev.tz) * f, up: (prev.up ?? 0) + ((p.up ?? 0) - (prev.up ?? 0)) * f };
    }
    length += seg;
    prev = p;
  }
  const end = at ?? prev;
  return { tx: end.tx, tz: end.tz, up: end.up ?? 0, length };
}

/** Test seam. */
export function _resetVillagePathsForTest(): void {
  _obstacles = null;
}
