/**
 * landGrid — the land grid over the whole planet.
 *
 * A flat sheet of 2.5 m blocks can't wrap a ball, so the planet is cut into
 * twelve faces like a dodecahedron. Each face is its own flat sheet, seen
 * straight on from above its middle, which keeps every block within 26 % of
 * square. Face 0 is the village's and is exactly the sheet land was always
 * claimed on, so older claims keep their blocks. The other faces use the
 * same `cx`/`cz` numbers further along the right axis (`FACE_SPAN_CELLS`
 * apart), so claims, signatures and plots need nothing new.
 *
 * The village sheet used to run on to the planet's edge. A claim made out
 * there, past where face 0 ends now, still holds its ground: `normalToTangent`
 * gives that ground its old numbers, unless a neighbour face's block on the
 * same spot was claimed first.
 */
import { EARTH_RADIUS, getEarthLocalSiteFrame, type Vec3 } from '@/lib/brain/earth';
import { sampleSurfaceLift } from '@/lib/brain/surfaceProfile';
import { WORLD_GRID_ORIGIN_ANCHOR } from '@/lib/world/buildGrid';
import { getLandClaim } from '@/lib/world/landClaimsStore';
import { PLOT_CELL, getPlotAtCell, tangentToCell, type LandPlot } from '@/lib/world/landPlots';

export interface LandFace { normal: Vec3; right: Vec3; forward: Vec3 }
type Cell = { cx: number; cz: number };

export const LAND_FACE_COUNT = 12;
/** Blocks between the middles of two faces' number ranges. A face needs about 1,360. */
export const FACE_SPAN_CELLS = 2000;
const FACE_SPAN_M = FACE_SPAN_CELLS * PLOT_CELL;

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0],
];
function unit(v: Vec3): Vec3 {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}

let faces: LandFace[] | null = null;
/** The twelve faces; 0 is the village's. */
export function landFaces(): readonly LandFace[] {
  if (faces) return faces;
  const v = getEarthLocalSiteFrame(WORLD_GRID_ORIGIN_ANCHOR);
  const out: LandFace[] = [v];
  // Two rings of five round the village's axis, turned half a step apart.
  for (const side of [1, -1]) {
    for (let k = 0; k < 5; k++) {
      const a = ((2 * k + (side < 0 ? 1 : 0)) * Math.PI) / 5;
      const up = side / Math.sqrt(5), c = (2 / Math.sqrt(5)) * Math.cos(a), s = (2 / Math.sqrt(5)) * Math.sin(a);
      const normal = unit([
        v.normal[0] * up + v.right[0] * c + v.forward[0] * s,
        v.normal[1] * up + v.right[1] * c + v.forward[1] * s,
        v.normal[2] * up + v.right[2] * c + v.forward[2] * s,
      ]);
      // Forward points at the village, as near as the ground allows.
      const d = dot(v.normal, normal);
      const forward = unit([
        v.normal[0] - normal[0] * d, v.normal[1] - normal[1] * d, v.normal[2] - normal[2] * d,
      ]);
      out.push({ normal, forward, right: cross(forward, normal) });
    }
  }
  const under: Vec3 = [-v.normal[0], -v.normal[1], -v.normal[2]];
  out.push({ normal: under, forward: v.forward, right: cross(v.forward, under) });
  faces = out;
  return out;
}

/** The face a spot belongs to: the one whose middle is nearest. */
export function landFaceAt(n: Vec3): number {
  const all = landFaces();
  let best = 0, bestDot = -Infinity;
  for (let i = 0; i < all.length; i++) {
    const d = dot(n, all[i].normal);
    if (d > bestDot + 1e-12) { best = i; bestDot = d; }
  }
  return best;
}

/** The face a grid position is numbered on (outside 0–11: no such ground). */
export function landFaceOfTangent(tx: number): number {
  return Math.round(tx / FACE_SPAN_M);
}

/** Grid position of `n` as the sheet of `face` numbers it. */
export function tangentOnFace(n: Vec3, face: number): { tx: number; tz: number } {
  const f = landFaces()[face];
  const r = EARTH_RADIUS + sampleSurfaceLift(n);
  return { tx: dot(n, f.right) * r + face * FACE_SPAN_M, tz: dot(n, f.forward) * r };
}

/** Grid position (m) of an Earth-local direction, anywhere on the planet. */
export function normalToTangent(n: Vec3): { tx: number; tz: number } {
  const face = landFaceAt(n);
  const at = tangentOnFace(n, face);
  if (face === 0 || dot(n, landFaces()[0].normal) <= 0) return at;
  const old = tangentOnFace(n, 0);
  const oldCell = tangentToCell(old.tx, old.tz);
  const held = getPlotAtCell(oldCell.cx, oldCell.cz);
  if (!held) return at;
  const c = tangentToCell(at.tx, at.tz);
  const here = getPlotAtCell(c.cx, c.cz);
  // The block's own claim time: a plot carries the oldest time of all its blocks.
  const since = (cell: Cell, plot: LandPlot) => getLandClaim(cell.cx, cell.cz)?.claimedAt ?? plot.claimedAt;
  return here && since(c, here) < since(oldCell, held) ? at : old;
}

/** The face whose block lines run past `n`, for squaring a building up with its land. */
export function landFrameAt(n: Vec3): LandFace {
  return landFaces()[landFaceOfTangent(normalToTangent(n).tx)];
}

/** The direction at a grid position, on a sphere `r` metres round. */
function directionAt(tx: number, tz: number, r: number): Vec3 {
  const all = landFaces();
  const face = Math.max(0, Math.min(all.length - 1, landFaceOfTangent(tx)));
  const f = all[face];
  const a = Math.max(-1, Math.min(1, (tx - face * FACE_SPAN_M) / r));
  const b = Math.max(-1, Math.min(1, tz / r));
  const c = Math.sqrt(Math.max(0, 1 - a * a - b * b));
  return unit([
    f.normal[0] * c + f.right[0] * a + f.forward[0] * b,
    f.normal[1] * c + f.right[1] * a + f.forward[1] * b,
    f.normal[2] * c + f.right[2] * a + f.forward[2] * b,
  ]);
}

/** Quick direction of a grid position, ignoring the terrain: for distances and views. */
export function tangentDirection(tx: number, tz: number): Vec3 {
  return directionAt(tx, tz, EARTH_RADIUS);
}

/** Metres in a straight line between two Earth-local directions at sea level. */
export function chordMetres(a: Vec3, b: Vec3): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) * EARTH_RADIUS;
}

/**
 * Inverse of `normalToTangent`: the Earth-local point on the visible ground
 * (plus `extraLift` m) at a grid position. Anything drawn on the land grid
 * goes through this, so the block a player sees is the block ownership uses.
 */
export function tangentToSurfaceLocal(tx: number, tz: number, extraLift = 0): Vec3 {
  let r = EARTH_RADIUS;
  let n = directionAt(tx, tz, r);
  // The radius depends on the terrain at the point, so settle it: at once on
  // the flat, in a few more passes on a beach.
  for (let i = 0; i < 12; i++) {
    const next = EARTH_RADIUS + sampleSurfaceLift(n);
    if (Math.abs(next - r) < 1e-4) break;
    r = next;
    n = directionAt(tx, tz, r);
  }
  r = EARTH_RADIUS + sampleSurfaceLift(n) + extraLift;
  return [n[0] * r, n[1] * r, n[2] * r];
}

/** Exact Earth-local direction of a grid position. */
function groundDirection(tx: number, tz: number): Vec3 {
  return unit(tangentToSurfaceLocal(tx, tz));
}

/**
 * Is there ground with this block's number? On the added faces a block must
 * reach onto its face; the village sheet keeps every number it ever had.
 */
export function blockExists(cx: number, cz: number): boolean {
  const face = landFaceOfTangent((cx + 0.5) * PLOT_CELL);
  if (face === 0) return true;
  if (face < 0 || face >= LAND_FACE_COUNT) return false;
  const x = (cx + 0.5) * PLOT_CELL - face * FACE_SPAN_M, z = (cz + 0.5) * PLOT_CELL;
  if (Math.hypot(x, z) > EARTH_RADIUS * 0.7) return false;
  // Its middle is on the face, or within half a block's diagonal of it.
  const mid = groundDirection((cx + 0.5) * PLOT_CELL, (cz + 0.5) * PLOT_CELL);
  const all = landFaces();
  return dot(mid, all[face].normal) >= dot(mid, all[landFaceAt(mid)].normal) - (1.1 * PLOT_CELL) / EARTH_RADIUS;
}

/** Is the middle of this block on its own face, so it can be claimed whole? */
export function blockIsWhole(cx: number, cz: number): boolean {
  const mid = groundDirection((cx + 0.5) * PLOT_CELL, (cz + 0.5) * PLOT_CELL);
  return landFaceAt(mid) === landFaceOfTangent((cx + 0.5) * PLOT_CELL);
}

const SIDES = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const;

/**
 * Blocks of another face that lie against side (ox, oz) of a block. Empty
 * away from the joins, where the next block is simply (cx + ox, cz + oz).
 */
export function blocksAcrossJoin(cx: number, cz: number, ox: number, oz: number): Cell[] {
  const face = landFaceOfTangent((cx + 0.5) * PLOT_CELL);
  const at = (out: number, along: number): [number, number] => [
    (cx + 0.5 + ox * (0.5 + out) + oz * along) * PLOT_CELL,
    (cz + 0.5 + oz * (0.5 + out) + ox * along) * PLOT_CELL,
  ];
  // Cheap first look, wide enough for what the terrain can shift.
  if (landFaceAt(tangentDirection(...at(8, 0))) === face) return [];
  const found = new Map<string, Cell>();
  for (const along of [0, -0.4, 0.4]) {
    const t = normalToTangent(groundDirection(...at(0.1, along)));
    if (landFaceOfTangent(t.tx) === face) continue;
    const c = tangentToCell(t.tx, t.tz);
    found.set(`${c.cx}:${c.cz}`, c);
  }
  return [...found.values()];
}

/** Links across the joins between the given blocks, both ways, by block key. */
export function joinLinks(cells: Iterable<Cell>): Map<string, string[]> {
  const list = [...cells];
  const has = new Set(list.map((c) => `${c.cx}:${c.cz}`));
  const links = new Map<string, string[]>();
  const link = (a: string, b: string) => {
    const l = links.get(a);
    if (!l) links.set(a, [b]);
    else if (!l.includes(b)) l.push(b);
  };
  for (const c of list) {
    const k = `${c.cx}:${c.cz}`;
    for (const [ox, oz] of SIDES) {
      for (const o of blocksAcrossJoin(c.cx, c.cz, ox, oz)) {
        const ok = `${o.cx}:${o.cz}`;
        if (has.has(ok)) { link(k, ok); link(ok, k); }
      }
    }
  }
  return links;
}
