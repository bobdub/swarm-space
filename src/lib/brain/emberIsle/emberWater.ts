/**
 * emberWater — the lake and rivers of Ember's Brew as real hollows in the
 * ground, holding real water, as the village pond is (`nature/pondCarve.ts`).
 *
 * The rivers follow the plan's lines (`EMBER_TRACES`), so they bend: their
 * beds are worked out once on a grid of `STEP_M` over the island, only near
 * the water. The walker stands on the same grid's triangles that are drawn
 * (`terrainGeometry.ts`), and the Earth mesh is cut open where they lie
 * (`emberWaterMask`). A river's water only ever falls on its way to the sea.
 * Pure functions of the plan and the baked terrain: nothing is sent.
 */
import { EARTH_RADIUS, type Vec3 } from '../earth';
import { sampleTerrainLift } from '../terrainMesh';
import { EMBER_ISLE_CENTRE, isByEmberIsle } from './emberIsleSite';
import { EMBER_ISLE_NORTH, EMBER_ISLE_RIGHT, EMBER_TRACES, emberIsleNormal, emberMetres, traceLine, type Trace } from './emberIslePlan';

export const STEP_M = 0.6;
/** From the water's edge to the top of the bank (m). */
export const BANK_M = 1.3;
/** How far the water stands below the lowest ground beside it (m). */
const FREEBOARD_M = 0.3;
/** Grid squares each way from the island's middle. */
const HALF = 1000;
export const EMBER_GRID = HALF * 2 + 1;
/** A river's bed runs this far out under the sea before it ends. */
const SEA_END_M = -0.9;

interface Reach { x: number; z: number; r: number; level: number; depth: number }

export interface EmberWater {
  /** Grid square to node, or −1. */
  index: Int32Array;
  x: Float32Array; z: Float32Array;
  /** Baked ground, carved ground, and the water's level, over mean sea level (m). */
  baked: Float32Array; ground: Float32Array; level: Float32Array;
  /** Share of the way down to the bed, 0 at the bank's top. */
  weight: Float32Array;
}

/** The ground as it was before any water: what bridges are built on. */
export const emberBankAt = (n: Vec3): number => sampleTerrainLift(n);

const smooth = (t: number) => { const u = Math.max(0, Math.min(1, t)); return u * u * (3 - 2 * u); };
/** Where a closed line crosses the row at `z`: a spot is inside it when an odd number of these lie to its right. */
const crossingsAt = (ring: readonly [number, number][], z: number): number[] => ring.flatMap((a, i) => {
  const b = ring[(i + ring.length - 1) % ring.length];
  return a[1] > z !== b[1] > z ? [((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1]) + a[0]] : [];
});

/** The lowest ground within `r` of a point. */
function lowest(x: number, z: number, r: number): number {
  let low = sampleTerrainLift(emberIsleNormal(x, z));
  for (let i = 0; i < 8; i++) low = Math.min(low, sampleTerrainLift(emberIsleNormal(x + Math.cos((i * Math.PI) / 4) * r, z + Math.sin((i * Math.PI) / 4) * r)));
  return low;
}

function river(t: Trace, from: number): Reach[] {
  const line = traceLine(t, 0.5);
  const end = line.findIndex(([x, z]) => sampleTerrainLift(emberIsleNormal(x, z)) < SEA_END_M);
  let level = from;
  return line.slice(0, end < 0 ? line.length : end).map(([x, z], i, all) => {
    // Wider where a pool is, and back to its own width either side of it.
    let half = t.widthM / 2, depth = t.depthM!;
    for (const p of t.pools ?? []) {
      const s = smooth(1 - (Math.hypot(x - p.at[0], z - p.at[1]) - p.longM) / 9);
      half += (p.widthM / 2 - t.widthM / 2) * s;
      depth += (p.depthM - t.depthM!) * s;
    }
    const r = half + BANK_M;
    level = Math.min(level, lowest(x, z, r + STEP_M * 2) - FREEBOARD_M);
    return { x, z, r, level, depth: depth * smooth((all.length - i) / 14) };
  });
}

let water: EmberWater | null = null;

export function emberWater(): EmberWater {
  if (water) return water;
  const lake = EMBER_TRACES.find((t) => t.id === 'lake')!;
  const shore = traceLine(lake, 0.5);
  const lakeLevel = shore.reduce((m, [x, z]) => Math.min(m, lowest(x, z, BANK_M)), Infinity) - FREEBOARD_M;
  const reaches = EMBER_TRACES.filter((t) => t.kind === 'water' && !t.closed).flatMap((t) => river(t, t.id === 'lake-stream' ? lakeLevel : Infinity));
  // How deep each grid square is cut, and by which water.
  const cut = new Map<number, { w: number; level: number; floor: number }>();
  const put = (i: number, j: number, w: number, level: number, depth: number) => {
    const key = (j + HALF) * EMBER_GRID + i + HALF;
    const had = cut.get(key);
    if (!had || w > had.w) cut.set(key, { w, level, floor: level - depth });
  };
  const near = (x: number, z: number, r: number, each: (i: number, j: number, d: number) => void) => {
    const m = r + STEP_M * 1.6;
    const from = (v: number) => Math.max(-HALF, Math.floor((v - m) / STEP_M)), to = (v: number) => Math.min(HALF, Math.ceil((v + m) / STEP_M));
    for (let i = from(x); i <= to(x); i++) {
      for (let j = from(z); j <= to(z); j++) each(i, j, Math.hypot(i * STEP_M - x, j * STEP_M - z));
    }
  };
  for (const p of reaches) near(p.x, p.z, p.r, (i, j, d) => put(i, j, smooth((p.r - d) / (p.r * 0.8)), p.level, p.depth));
  // How near the shore each square is, as far in as the bed still slopes (5 m), and then row by row what the shore holds.
  const edge = new Map<number, number>();
  const at = (i: number, j: number) => (j + HALF) * EMBER_GRID + i + HALF;
  for (const [x, z] of shore) near(x, z, 5, (i, j, d) => { if (d < (edge.get(at(i, j)) ?? Infinity)) edge.set(at(i, j), d); });
  const [xs, zs] = [shore.map((p) => p[0]), shore.map((p) => p[1])], out = BANK_M + STEP_M * 2;
  const [i0, i1] = [Math.floor((Math.min(...xs) - out) / STEP_M), Math.ceil((Math.max(...xs) + out) / STEP_M)];
  for (let j = Math.floor((Math.min(...zs) - out) / STEP_M); j <= Math.ceil((Math.max(...zs) + out) / STEP_M); j++) {
    const crossings = crossingsAt(shore, j * STEP_M);
    for (let i = i0; i <= i1; i++) {
      const off = edge.get(at(i, j)) ?? Infinity, inside = crossings.filter((x) => i * STEP_M < x).length % 2 === 1;
      const d = inside ? BANK_M + off : BANK_M - off;
      if (d > -STEP_M * 1.6) put(i, j, smooth(d / 5), lakeLevel, lake.depthM!);
    }
  }
  const n = cut.size;
  const made: EmberWater = {
    index: new Int32Array(EMBER_GRID * EMBER_GRID).fill(-1), x: new Float32Array(n), z: new Float32Array(n),
    baked: new Float32Array(n), ground: new Float32Array(n), level: new Float32Array(n), weight: new Float32Array(n),
  };
  let k = 0;
  for (const [key, c] of cut) {
    const x = ((key % EMBER_GRID) - HALF) * STEP_M, z = (Math.floor(key / EMBER_GRID) - HALF) * STEP_M;
    const baked = sampleTerrainLift(emberIsleNormal(x, z));
    made.index[key] = k;
    made.x[k] = x; made.z[k] = z; made.baked[k] = baked; made.level[k] = c.level; made.weight[k] = c.w;
    made.ground[k] = baked + Math.min(0, c.floor - baked) * c.w;
    k++;
  }
  return water = made;
}

/** The three nodes round a spot and their shares, split as the drawn triangles are; null where there is no carving. */
function corners(n: Vec3): { ids: [number, number, number]; w: [number, number, number] } | null {
  if (!isByEmberIsle(n)) return null;
  const m = emberMetres(n);
  if (!m) return null;
  const gx = m[0] / STEP_M + HALF, gz = m[1] / STEP_M + HALF;
  const i = Math.floor(gx), j = Math.floor(gz);
  if (i < 0 || j < 0 || i >= EMBER_GRID - 1 || j >= EMBER_GRID - 1) return null;
  const { index, weight } = emberWater();
  const at = j * EMBER_GRID + i;
  const [a, b, c, d] = [index[at], index[at + 1], index[at + EMBER_GRID], index[at + EMBER_GRID + 1]];
  if (a < 0 || b < 0 || c < 0 || d < 0 || Math.max(weight[a], weight[b], weight[c], weight[d]) <= 0) return null;
  const [u, v] = [gx - i, gz - j];
  return u + v <= 1 ? { ids: [a, b, c], w: [1 - u - v, u, v] } : { ids: [d, c, b], w: [u + v - 1, 1 - u, 1 - v] };
}
const mix = (f: Float32Array, c: { ids: number[]; w: number[] }) => f[c.ids[0]] * c.w[0] + f[c.ids[1]] * c.w[1] + f[c.ids[2]] * c.w[2];

/** The bed or bank of the island's lake and rivers (m above mean sea level), or null away from them. */
export function emberWaterGroundAt(n: Vec3): number | null {
  const c = corners(n);
  // By how much it is cut, so it meets the meadow without a step.
  return c && sampleTerrainLift(n) + mix(emberWater().ground, c) - mix(emberWater().baked, c);
}

/** The level of the island's own water (m above mean sea level), or null away from it. */
export function emberWaterLevelAt(n: Vec3): number | null {
  const c = corners(n);
  return c && mix(emberWater().level, c);
}

/** Metres of the island's own water over the ground here; 0 on a bank and away from it. */
export function emberWaterDepthAt(n: Vec3): number {
  const ground = emberWaterGroundAt(n);
  return ground === null ? 0 : Math.max(0, emberWaterLevelAt(n)! - ground);
}

/** Where the level map says there is no water. */
export const EMBER_DRY = -1000;
/** The water's level (m above mean sea level) at every grid square, `EMBER_DRY` away from it. */
export function emberLevelMap(): Float32Array {
  const { index, level, weight } = emberWater();
  return Float32Array.from(index, (node) => (node >= 0 && weight[node] > 0 ? level[node] : EMBER_DRY));
}

/** Grid squares to a radian, and from the island's middle to the grid's edge. */
const PER_RADIAN = (EARTH_RADIUS / STEP_M).toFixed(4), TO_EDGE = (HALF + 0.5).toFixed(1);
/** `emberLevel(v, map)`: the level under a direction given as its shares along the island's right, north and up. */
export const EMBER_LEVEL_GLSL = /* glsl */ `
  float emberLevel(vec3 v, highp sampler2D map) {
    if (v.z < 0.87) return ${EMBER_DRY.toFixed(1)};
    float s = max(length(v.xy), 1e-7);
    vec2 at = (v.xy * (atan(s, v.z) * ${PER_RADIAN} / s) + ${TO_EDGE}) / ${EMBER_GRID.toFixed(1)};
    if (at.x < 0.0 || at.y < 0.0 || at.x > 1.0 || at.y > 1.0) return ${EMBER_DRY.toFixed(1)};
    return texture2D(map, at).r;
  }
`;

const glsl = (v: Vec3) => `vec3(${v.map((x) => x.toFixed(8)).join(', ')})`;
/** `emberCut(n, mask)`: is the ground in this Earth-local direction cut open for the water's own bed? As `emberMetres`. */
export const EMBER_CUT_GLSL = /* glsl */ `
  bool emberCut(vec3 n, sampler2D mask) {
    float up = dot(n, ${glsl(EMBER_ISLE_CENTRE)});
    if (up < 0.87) return false;
    vec2 m = vec2(dot(n, ${glsl(EMBER_ISLE_RIGHT)}), dot(n, ${glsl(EMBER_ISLE_NORTH)}));
    float s = max(length(m), 1e-7);
    m *= atan(s, up) * ${PER_RADIAN} / s;
    vec2 at = (m + ${TO_EDGE}) / ${EMBER_GRID.toFixed(1)};
    if (at.x < 0.0 || at.y < 0.0 || at.x > 1.0 || at.y > 1.0) return false;
    return texture2D(mask, at).r > 0.5;
  }
`;
