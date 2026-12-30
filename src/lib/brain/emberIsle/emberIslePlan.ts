/**
 * emberIslePlan — the village of Ember's Brew (MindsGaming, Wattpad) traced
 * on its island: each place, road and stream of the story's map.
 *
 * The plan is written in the units of that map (x to the right, y down, the
 * dragon's mountain at the top) and laid on the ground at `METRES_PER_UNIT`,
 * its top towards the dragons' roost. It is a tracing, to build on: marks on
 * the ground and a signpost at each place, only the scarecrow built, and no real water.
 */
import { EARTH_RADIUS, type Vec3 } from '../earth';
import { starboardOf, travel } from '../sea/dockSite';
import { EMBER_ISLE_CENTRE } from './emberIsleSite';

export type PlanPoint = readonly [x: number, y: number];
export type TraceKind = 'road' | 'path' | 'water' | 'mountain' | 'building' | 'field';

export interface Trace {
  id: string;
  kind: TraceKind;
  /** The line's points in plan units; a curve runs through them unless `straight`. */
  points: readonly PlanPoint[];
  widthM: number;
  closed?: boolean;
  straight?: boolean;
}

export interface EmberPlace { id: string; label: string; at: PlanPoint }

const MIDDLE: PlanPoint = [560, 480];
export const METRES_PER_UNIT = 0.24;

/** Earth-local tangent at the island's middle, towards the dragons' roost (the South Pole). */
export const EMBER_ISLE_NORTH: Vec3 = (() => {
  const [x, y, z] = EMBER_ISLE_CENTRE;
  const l = Math.hypot(x, z);
  return [(x * y) / l, -l, (z * y) / l];
})();
const RIGHT = starboardOf(EMBER_ISLE_CENTRE, EMBER_ISLE_NORTH);

/** Earth-local unit normal `right` and `north` metres from the island's middle. */
export function emberIsleNormal(right: number, north: number): Vec3 {
  const d = Math.hypot(right, north);
  if (d < 1e-9) return EMBER_ISLE_CENTRE;
  const t = [0, 1, 2].map((i) => (RIGHT[i] * right + EMBER_ISLE_NORTH[i] * north) / d) as Vec3;
  return travel(EMBER_ISLE_CENTRE, t, d);
}

/** Metres right of and north of the island's middle for a point of the plan. */
export const planMetres = ([x, y]: PlanPoint): [number, number] =>
  [(x - MIDDLE[0]) * METRES_PER_UNIT, (MIDDLE[1] - y) * METRES_PER_UNIT];

export const planNormal = (p: PlanPoint): Vec3 => emberIsleNormal(...planMetres(p));

/** Where each signpost stands: beside its place, clear of the road. */
export const EMBER_PLACES: readonly EmberPlace[] = [
  { id: 'throne', label: "Ember's throne", at: [962, 118] },
  { id: 'tablet', label: 'Stone tablet', at: [1012, 172] },
  { id: 'mountain', label: 'The longest hill', at: [935, 300] },
  { id: 'bar', label: 'Potions of Ale', at: [955, 662] },
  { id: 'bartender', label: "Bartender's grave", at: [1048, 668] },
  { id: 'lake', label: 'The lake', at: [840, 530] },
  { id: 'toad-bridge', label: "Toad's bridge", at: [715, 502] },
  { id: 'stump', label: 'The stump', at: [752, 445] },
  { id: 'pumpkins', label: 'Pumpkin patch', at: [605, 448] },
  { id: 'scarecrow', label: 'Scarecrow', at: [484, 368] },
  { id: 'well', label: 'Well of Souls', at: [462, 398] },
  { id: 'house', label: 'House by the well', at: [425, 352] },
  { id: 'barn', label: 'Barn', at: [358, 322] },
  { id: 'ember-grave', label: "Little Ember's grave", at: [512, 335] },
  { id: 'sue', label: "Sue's hut", at: [668, 588] },
  { id: 'graves', label: 'Jack and Sue', at: [792, 588] },
  { id: 'blueberries', label: 'Blueberry patch', at: [595, 572] },
  { id: 'stand', label: 'Trading stand', at: [466, 600] },
  { id: 'farm', label: "Farmer Bill's farm", at: [455, 762] },
  { id: 'frog-bridge', label: "Frog's bridge", at: [312, 610] },
  { id: 'forest-path', label: 'Forest path', at: [248, 590] },
  { id: 'chopped-tree', label: 'Chopped tree', at: [205, 603] },
  { id: 'still', label: 'The still', at: [132, 722] },
  { id: 'cane', label: "Cane's cottage", at: [122, 818] },
  { id: 'corn', label: 'Corn and wheat', at: [205, 775] },
];

/** The scarecrow's own spot, and what it looks towards (`nature/scarecrowSite.ts`). */
export const EMBER_SCARECROW: { at: PlanPoint; watches: PlanPoint } = { at: [480, 386], watches: [605, 392] };

const rect = (x: number, y: number, w: number, h: number): readonly PlanPoint[] =>
  [[x - w / 2, y - h / 2], [x + w / 2, y - h / 2], [x + w / 2, y + h / 2], [x - w / 2, y + h / 2]];
const ring = (x: number, y: number, rx: number, ry: number): readonly PlanPoint[] =>
  Array.from({ length: 12 }, (_, i): PlanPoint => [x + Math.cos((i * Math.PI) / 6) * rx, y + Math.sin((i * Math.PI) / 6) * ry]);
const building = (id: string, x: number, y: number, w: number, h: number): Trace =>
  ({ id, kind: 'building', points: rect(x, y, w, h), widthM: 0.5, closed: true, straight: true });
const field = (id: string, x: number, y: number, w: number, h: number): Trace =>
  ({ id, kind: 'field', points: rect(x, y, w, h), widthM: 0.6, closed: true, straight: true });

/** Drawn in this order, so a road lies over the water it crosses. */
export const EMBER_TRACES: readonly Trace[] = [
  { id: 'frog-stream', kind: 'water', widthM: 3.5, points: [[272, 500], [290, 570], [285, 640], [272, 740], [300, 880]] },
  { id: 'bar-stream', kind: 'water', widthM: 3.5, points: [[1118, 430], [1092, 520], [1098, 610], [1062, 740], [1040, 820]] },
  { id: 'lake', kind: 'water', widthM: 3, closed: true, points: ring(840, 478, 78, 36) },
  { id: 'lake-stream', kind: 'water', widthM: 2, points: [[764, 485], [730, 505], [690, 500], [640, 520]] },
  { id: 'mountain-foot', kind: 'mountain', widthM: 1.2, closed: true, points: [[860, 330], [880, 190], [925, 95], [985, 62], [1050, 110], [1085, 210], [1112, 330], [1020, 378], [930, 372]] },
  field('corn-field', 185, 825, 110, 76),
  field('pumpkin-field', 605, 392, 180, 74),
  field('blueberry-field', 598, 602, 92, 34),
  { id: 'main-road', kind: 'road', widthM: 4, points: [[60, 640], [180, 630], [285, 633], [430, 641], [560, 640], [760, 641], [955, 640]] },
  { id: 'mountain-road', kind: 'road', widthM: 3, points: [[955, 640], [980, 530], [960, 440], [950, 392], [985, 350], [1022, 310], [985, 270], [945, 235], [975, 195], [990, 165], [985, 135]] },
  { id: 'farm-lane', kind: 'path', widthM: 2.4, points: [[400, 638], [400, 690], [425, 762]] },
  { id: 'mushroom-path', kind: 'path', widthM: 2, points: [[165, 632], [170, 700], [150, 745], [100, 795]] },
  { id: 'forest-path', kind: 'path', widthM: 2, points: [[225, 632], [224, 545], [290, 480], [360, 445], [445, 420]] },
  { id: 'lake-path', kind: 'path', widthM: 2, points: [[958, 430], [860, 412], [790, 418], [738, 488], [720, 440], [660, 440], [560, 446], [445, 420]] },
  { id: 'sue-path', kind: 'path', widthM: 2, points: [[694, 638], [695, 603]] },
  { id: 'sons-trail', kind: 'path', widthM: 1.2, points: [[460, 800], [560, 850], [690, 838], [800, 800], [920, 775], [1010, 730], [1005, 690]] },
  building('bar-floor', 990, 672, 62, 40),
  building('castle-floor', 982, 112, 62, 32),
  building('farm-house', 430, 792, 50, 36),
  building('sue-hut', 695, 588, 30, 24),
  building('sue-shed', 745, 590, 20, 16),
  building('well-house', 425, 376, 38, 28),
  building('well-barn', 372, 342, 30, 24),
  building('cane-cottage', 88, 815, 36, 28),
];

/** A trace as ground points about `stepM` apart, in metres right and north of the middle. */
export function traceLine(t: Trace, stepM = 2): [number, number][] {
  const p = t.points.map(planMetres);
  const n = p.length;
  const get = (i: number) => (t.closed ? p[(i + n) % n] : p[Math.max(0, Math.min(n - 1, i))]);
  const out: [number, number][] = [];
  const legs = t.closed ? n : n - 1;
  for (let i = 0; i < legs; i++) {
    const [a, b, c, d] = [get(i - 1), get(i), get(i + 1), get(i + 2)];
    const steps = Math.max(1, Math.ceil(Math.hypot(c[0] - b[0], c[1] - b[1]) / stepM));
    for (let k = 0; k < steps; k++) {
      const u = k / steps;
      // Catmull-Rom through the points, or the straight side of a building.
      const mix = (j: 0 | 1) => t.straight
        ? b[j] + (c[j] - b[j]) * u
        : 0.5 * (2 * b[j] + (c[j] - a[j]) * u + (2 * a[j] - 5 * b[j] + 4 * c[j] - d[j]) * u * u + (3 * b[j] - a[j] - 3 * c[j] + d[j]) * u * u * u);
      out.push([mix(0), mix(1)]);
    }
  }
  out.push(t.closed ? out[0] : p[n - 1]);
  return out;
}

/** The lines to draw for a trace: a building's or field's sides one by one, so its corners stay square. */
export function traceRuns(t: Trace): [number, number][][] {
  if (!t.straight) return [traceLine(t)];
  return t.points.map((p, i) => traceLine({ ...t, closed: false, points: [p, t.points[(i + 1) % t.points.length]] }));
}

/** Room (m) kept clear round a signpost. */
const POST_CLEAR_M = 2.5;
const CELL_M = 4;
let clear: Map<string, [number, number, number][]> | null = null;

/** Every kept-clear disc, filed under the grid squares it could touch. */
function clearDiscs() {
  if (clear) return clear;
  clear = new Map();
  const add = (x: number, z: number, r: number) => {
    const key = `${Math.floor(x / CELL_M)}:${Math.floor(z / CELL_M)}`;
    const list = clear!.get(key);
    if (list) list.push([x, z, r]); else clear!.set(key, [[x, z, r]]);
  };
  for (const t of EMBER_TRACES) for (const [x, z] of traceLine(t)) add(x, z, t.widthM / 2 + 0.6);
  for (const p of [...EMBER_PLACES.map((s) => s.at), EMBER_SCARECROW.at]) add(...planMetres(p), POST_CLEAR_M);
  return clear;
}

/** Is this Earth-local spot on a traced line or by a signpost, or within `marginM` of one? */
export function onEmberTrace(n: Vec3, marginM: number): boolean {
  const dot = (v: Vec3) => n[0] * v[0] + n[1] * v[1] + n[2] * v[2];
  const up = dot(EMBER_ISLE_CENTRE);
  if (up < 0.98) return false;
  // Arc metres from the middle, as `emberIsleNormal` lays them out.
  const [r, f] = [dot(RIGHT), dot(EMBER_ISLE_NORTH)];
  const s = Math.hypot(r, f);
  const k = s < 1e-9 ? 0 : (Math.atan2(s, up) * EARTH_RADIUS) / s;
  const [x, z] = [r * k, f * k];
  const discs = clearDiscs();
  const reach = Math.ceil((marginM + 3) / CELL_M);
  const [i, j] = [Math.floor(x / CELL_M), Math.floor(z / CELL_M)];
  for (let a = -reach; a <= reach; a++) for (let b = -reach; b <= reach; b++) {
    for (const [dx, dz, dr] of discs.get(`${i + a}:${j + b}`) ?? []) if (Math.hypot(x - dx, z - dz) < dr + marginM) return true;
  }
  return false;
}
