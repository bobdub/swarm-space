/**
 * emberPaths — the ways the people of Ember's Brew walk: out of a house by
 * its door, along the roads and over the bridges, and in at another door, up
 * its stairs if need be. Worked out from the same numbers the houses, roads,
 * fences and rivers are drawn from, so it is the same on every device.
 * Positions are metres right and north of the island's middle.
 */
import { groundElevationAt } from '../groundHeight';
import { siteToNormal } from '@/lib/world/structureFrame';
import { EMBER_BRIDGES, bridgeRiseAt, emberIsleNormal, emberMetres } from './emberIslePlan';
import { emberHouseDecks, emberHouseSites, houseSolids, stairOpensAt, type HouseSite } from './emberHouses';
import { roads, roadsTo } from './emberSigns';
import { emberSolids } from './emberSolids';
import { emberBankAt, emberWaterDepthAt } from './emberWater';

/** Somewhere to walk to: a spot out of doors, or one in a house's own frame on one of its floors. `by` is the way out of a tight spot, such as from behind a stall. */
export interface Waypoint { m: [number, number]; elevation: number; by?: [number, number]; house?: { id: string; x: number; z: number; level: number } }
/** A walk: its spots, how far along each lies, and how long it is (m). */
export interface Route { points: { m: [number, number]; elevation: number }[]; lengths: number[]; total: number }

/** Room round a walker's middle (m). */
const BODY_M = 0.24;
/** Cells indoors (m), and what it costs to climb over a bed or a chair, in metres. */
const CELL_M = 0.2, CLAMBER_M = 6;
/** How far from a door a road is looked for (m), and how near two spots go straight across. */
const ROAD_WITHIN_M = 160, STRAIGHT_M = 60;

const siteOf = (id: string): HouseSite => emberHouseSites().find((s) => s.house.id === id)!;
let deckMap: Map<string, (x: number, z: number) => number | null> | null = null;
/** Elevation of one of a house's floors or stairs at a spot in its frame. */
function deckAt(site: HouseSite, part: string, x: number, z: number): number | null {
  deckMap ??= new Map(emberHouseDecks().map((d) => {
    const s = siteOf(d.id.split(':')[1]);
    return [d.id, (a: number, b: number) => d.elevationAt(siteToNormal(s.frame, a, -b))];
  }));
  return deckMap.get(`ember-house:${site.house.id}${part}`)?.(x, z) ?? null;
}

const toIsland = (site: HouseSite, x: number, z: number): [number, number] => emberMetres(siteToNormal(site.frame, x, -z))!;

export function waypointIn(id: string, x: number, z: number, level = 0): Waypoint {
  const site = siteOf(id), m = toIsland(site, x, z);
  const inside = Math.abs(x) <= site.house.halfW && Math.abs(z) <= site.house.halfD;
  const e = deckAt(site, level ? `:floor-${level}` : '', x, z) ?? outdoors(m);
  return inside || deckAt(site, '', x, z) !== null ? { m, elevation: e, house: { id, x, z, level } } : { m, elevation: outdoors(m) };
}
export const waypointAt = (m: [number, number]): Waypoint => ({ m, elevation: outdoors(m) });

/** The ground out of doors, or the bridge over it. */
function outdoors([x, z]: [number, number]): number {
  const n = emberIsleNormal(x, z);
  let e = groundElevationAt(n);
  for (const b of EMBER_BRIDGES) {
    const rise = bridgeRiseAt(b, n);
    if (rise !== null) e = Math.max(e, emberBankAt(n) + rise);
  }
  return e;
}

/** Does something stand here out of doors, or water? */
function blocked(x: number, z: number): boolean {
  for (const s of emberSolids()) {
    const [dx, dz] = [s.bx - s.ax, s.bz - s.az], l2 = dx * dx + dz * dz;
    const t = l2 ? Math.max(0, Math.min(1, ((x - s.ax) * dx + (z - s.az) * dz) / l2)) : 0;
    if (Math.hypot(x - s.ax - dx * t, z - s.az - dz * t) < s.r + BODY_M) return true;
  }
  const n = emberIsleNormal(x, z);
  for (const { house, frame } of emberHouseSites()) {
    const mid = emberMetres(frame.normal)!;
    // Every front looks up or down the plan, so a house lies square on it.
    if (Math.abs(x - mid[0]) < house.halfW + BODY_M && Math.abs(z - mid[1]) < house.halfD + BODY_M) return true;
  }
  return emberWaterDepthAt(n) > 0 && !EMBER_BRIDGES.some((b) => bridgeRiseAt(b, n) !== null);
}

/** Can one go straight from `a` to `b` out of doors? Nothing within `free` is in the way. */
export function isClearWay(a: readonly number[], b: readonly number[], free?: (x: number, z: number) => boolean): boolean {
  const steps = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.35);
  for (let i = 1; i < steps; i++) {
    const [x, z] = [a[0] + ((b[0] - a[0]) * i) / steps, a[1] + ((b[1] - a[1]) * i) / steps];
    if (!free?.(x, z) && blocked(x, z)) return false;
  }
  return true;
}

/** Across the grass if nothing is in the way, else by road. Null when no road can be reached. */
function outside(a: [number, number], b: [number, number]): [number, number][] | null {
  const across = Math.hypot(a[0] - b[0], a[1] - b[1]);
  if (across < STRAIGHT_M && isClearWay(a, b)) return [a, b];
  const { at } = roads();
  const reach = (p: [number, number]) => at.map((q, k) => ({ k, d: Math.hypot(q[0] - p[0], q[1] - p[1]) }))
    .filter(({ d }) => d < ROAD_WITHIN_M).sort((x, y) => x.d - y.d).find(({ k }) => isClearWay(p, at[k]))?.k;
  const [start, end] = [reach(a), reach(b)];
  if (start === undefined || end === undefined) return null;
  const { far, toward } = roadsTo(end, start);
  if (!Number.isFinite(far[start])) return null;
  const out: [number, number][] = [a, at[start]];
  for (let k = start; k !== end;) out.push(at[k = toward[k]]);
  out.push(b);
  return out;
}

/** The way over one floor of a house, round what stands on it. Its spots are in the house's frame. */
function acrossFloor(site: HouseSite, level: number, from: readonly [number, number], to: readonly [number, number]): [number, number][] {
  const h = site.house, base = level * h.storeyM, porch = h.porch?.depth ?? 0;
  const boxes = houseSolids(h).filter((b) => b.base < base + 0.5 && b.top > base + 0.1).map((b) => ({
    x0: b.r0 - BODY_M, x1: b.r1 + BODY_M, z0: -b.f1 - BODY_M, z1: -b.f0 + BODY_M, wall: b.top - b.base > h.storeyM - 0.05,
  }));
  for (const s of h.stairs) {
    if (s.level === level) boxes.push({ x0: s.x, x1: s.x + s.run, z0: s.z - s.width / 2, z1: s.z + s.width / 2 + BODY_M, wall: true });
    if (s.level === level - 1) boxes.push({ x0: stairOpensAt(h, s) - BODY_M, x1: s.x + s.run, z0: s.z - s.width / 2, z1: s.z + s.width / 2 + BODY_M, wall: true });
  }
  const cost = (x: number, z: number): number => {
    if (Math.abs(x) > h.halfW || Math.abs(z) > h.halfD) {
      if (level) return Infinity;
      const onPorch = porch > 0 && z > 0 && z <= h.halfD + porch && Math.abs(x - h.porch!.x) <= h.porch!.half - BODY_M;
      if (!onPorch && !site.steps.some((s) => Math.abs(x - s.x) <= Math.max(0.2, s.half - 0.2 - BODY_M) && (z - s.z) * s.dir >= -0.4 - porch && (z - s.z) * s.dir <= s.len + 0.5)) return Infinity;
    }
    let c = 1;
    for (const b of boxes) if (x > b.x0 && x < b.x1 && z > b.z0 && z < b.z1) { if (b.wall) return Infinity; c = CLAMBER_M / CELL_M; }
    return c;
  };
  const w = Math.ceil((h.halfW + 1) / CELL_M), d = Math.ceil((h.halfD + porch + 7) / CELL_M);
  const key = (i: number, j: number) => (i + w) * (2 * d + 1) + j + d;
  const cell = (p: readonly number[]): [number, number] => [Math.round(p[0] / CELL_M), Math.round(p[1] / CELL_M)];
  const [s, g] = [cell(from), cell(to)];
  const best = new Map([[key(...s), 0]]), came = new Map<number, [number, number]>();
  // Few cells and few steps: a plain list will do for the open ones.
  const open: { i: number; j: number; g: number; f: number }[] = [{ i: s[0], j: s[1], g: 0, f: 0 }];
  while (open.length) {
    let k = 0;
    for (let q = 1; q < open.length; q++) if (open[q].f < open[k].f) k = q;
    const { i, j, g: gone } = open.splice(k, 1)[0];
    if (i === g[0] && j === g[1]) break;
    if (gone > best.get(key(i, j))!) continue;
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
      const [x, y] = [i + a, j + b];
      if ((!a && !b) || Math.abs(x) > w || Math.abs(y) > d) continue;
      const there = x === g[0] && y === g[1];
      const c = Math.max(cost(x * CELL_M, y * CELL_M), a && b ? Math.max(cost(i * CELL_M, y * CELL_M), cost(x * CELL_M, j * CELL_M)) : 0);
      const next = gone + Math.hypot(a, b) * (there && !Number.isFinite(c) ? 1 : c);
      if (!(next < (best.get(key(x, y)) ?? Infinity))) continue;
      best.set(key(x, y), next); came.set(key(x, y), [i, j]);
      open.push({ i: x, j: y, g: next, f: next + Math.hypot(x - g[0], y - g[1]) });
    }
  }
  const back: [number, number][] = [[to[0], to[1]]];
  for (let c = came.get(key(...g)); c && (c[0] !== s[0] || c[1] !== s[1]); c = came.get(key(...c))) back.push([c[0] * CELL_M, c[1] * CELL_M]);
  back.push([from[0], from[1]]);
  return back.reverse();
}

type Spot = Route['points'][number];

/** From one spot of a house to another in it, by the stairs when they are on different floors. */
function indoors(site: HouseSite, a: { x: number; z: number; level: number }, b: { x: number; z: number; level: number }): Spot[] {
  const out: Spot[] = [];
  const add = (part: string, [x, z]: readonly [number, number]) => {
    const m = toIsland(site, x, z);
    out.push({ m, elevation: deckAt(site, part, x, z) ?? outdoors(m) });
  };
  let at: [number, number] = [a.x, a.z], level = a.level;
  const cross = (to: [number, number]) => { for (const p of acrossFloor(site, level, at, to)) add(level ? `:floor-${level}` : '', p); at = to; };
  while (level !== b.level) {
    const up = b.level > level, s = site.house.stairs.find((t) => t.level === (up ? level : level - 1))!;
    const foot: [number, number] = [s.x - 0.3, s.z], top: [number, number] = [s.x + s.run + 0.3, s.z];
    cross(up ? foot : top);
    for (let i = 0; i <= 10; i++) add(`:stairs-${s.level}`, [s.x + (s.run * (up ? i : 10 - i)) / 10, s.z]);
    at = up ? top : foot;
    level += up ? 1 : -1;
  }
  cross([b.x, b.z]);
  return out;
}

const routes = new Map<string, Route>();
const keyOf = (w: Waypoint) => (w.house ? `${w.house.id}:${w.house.x}:${w.house.z}:${w.house.level}` : w.m.map((v) => v.toFixed(2)).join());

/** The way from `a` to `b`, or null when there is none. */
export function emberRoute(a: Waypoint, b: Waypoint): Route | null {
  const key = `${keyOf(a)}>${keyOf(b)}`;
  const held = routes.get(key);
  if (held) return held;
  const made = findRoute(a, b);
  if (made) routes.set(key, made);
  return made;
}

function findRoute(a: Waypoint, b: Waypoint): Route | null {
  let spots: Spot[] | null = null, least = Infinity;
  const length = (p: Spot[]) => p.reduce((t, q, i) => (i ? t + Math.hypot(q.m[0] - p[i - 1].m[0], q.m[1] - p[i - 1].m[1]) : 0), 0);
  if (a.house && a.house.id === b.house?.id) spots = indoors(siteOf(a.house.id), a.house, b.house);
  else {
    // By whichever doors make the shorter way.
    const doors = (w: Waypoint): { spots: Spot[]; at: [number, number] }[] => {
      if (!w.house) return [{ spots: w.by ? spaced([w.m, w.by]) : [], at: w.by ?? w.m }];
      const site = siteOf(w.house.id);
      return site.steps.map((s) => {
        const foot = { x: s.x, z: s.z + s.dir * (s.len + 0.3), level: 0 };
        const way = indoors(site, w.house!, foot);
        return { spots: way, at: way[way.length - 1].m };
      });
    };
    const into = doors(b);
    for (const from of doors(a)) for (const to of into) {
      const mid = outside(from.at, to.at);
      if (!mid) continue;
      const all = [...from.spots, ...spaced(mid), ...[...to.spots].reverse()], l = length(all);
      if (l < least) { least = l; spots = all; }
    }
  }
  if (!spots) return null;
  const points = spots.filter((p, i) => !i || Math.hypot(p.m[0] - spots![i - 1].m[0], p.m[1] - spots![i - 1].m[1]) > 1e-6);
  const lengths = [0];
  for (let i = 1; i < points.length; i++) lengths.push(lengths[i - 1] + Math.hypot(points[i].m[0] - points[i - 1].m[0], points[i].m[1] - points[i - 1].m[1]));
  return { points, lengths, total: lengths[lengths.length - 1] };
}

/** With a spot at least every metre, each on the ground. */
function spaced(line: [number, number][]): Spot[] {
  const out: Spot[] = [{ m: line[0], elevation: outdoors(line[0]) }];
  for (let i = 1; i < line.length; i++) {
    const [a, b] = [line[i - 1], line[i]], n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1])));
    for (let k = 1; k <= n; k++) {
      const m: [number, number] = [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n];
      out.push({ m, elevation: outdoors(m) });
    }
  }
  return out;
}

/** Where somebody is `gone` metres along a route, and a spot just ahead of it. */
export function along(r: Route, gone: number): { m: [number, number]; elevation: number; dir: [number, number] } {
  let lo = 1, hi = r.points.length - 1;
  while (lo < hi) { const k = (lo + hi) >> 1; if (r.lengths[k] < gone) lo = k + 1; else hi = k; }
  const [a, b] = [r.points[lo - 1], r.points[lo]], l = r.lengths[lo] - r.lengths[lo - 1] || 1;
  const u = Math.max(0, Math.min(1, (gone - r.lengths[lo - 1]) / l));
  return {
    m: [a.m[0] + (b.m[0] - a.m[0]) * u, a.m[1] + (b.m[1] - a.m[1]) * u], elevation: a.elevation + (b.elevation - a.elevation) * u,
    dir: [(b.m[0] - a.m[0]) / l, (b.m[1] - a.m[1]) / l],
  };
}
