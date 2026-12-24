/**
 * landGrid — the land grid over the whole planet, and over the Moon and the
 * other planets.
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
 *
 * The Moon, Cindra, Verdane and Nivara are cut the same way, twelve faces
 * each, numbered on from the Earth's (`LAND_WORLDS`). A block number alone
 * says which world it is on. Directions and points of a block are those of
 * its own world's frame, which turns with its ground; `gridToWorldPoint`
 * takes them out into the scene.
 */
import {
  EARTH_RADIUS, MOON_RADIUS, getEarthLocalSiteFrame, getEarthPose, type EarthPose, type Vec3,
} from '@/lib/brain/earth';
import {
  EARTH_FRAME, earthLocalPointToWorld, fromFrame, toFrame, worldToEarthLocal, type Frame,
} from '@/lib/brain/footing';
import { groundElevationAt } from '@/lib/brain/groundHeight';
import { MOON_REACH_M, moonFrame, moonGroundAt } from '@/lib/brain/moon';
import { PLANETS, PLANET_REACH_M, planetFrame, type PlanetId } from '@/lib/brain/planets';
import { sampleSurfaceLift } from '@/lib/brain/surfaceProfile';
import { WORLD_GRID_ORIGIN_ANCHOR } from '@/lib/world/buildGrid';
import { getLandClaim } from '@/lib/world/landClaimsStore';
import { PLOT_CELL, getPlotAtCell, tangentToCell, type LandPlot } from '@/lib/world/landPlots';

export interface LandFace { normal: Vec3; right: Vec3; forward: Vec3 }
type Cell = { cx: number; cz: number };

/** Faces of one world. */
export const LAND_FACE_COUNT = 12;

export type LandWorldId = 'earth' | 'moon' | PlanetId;
/** World k has faces 12k to 12k + 11. Never change the order: every signed claim depends on it. */
export const LAND_WORLDS: readonly LandWorldId[] = ['earth', 'moon', 'cindra', 'verdane', 'nivara'];

interface Ground {
  /** As said in the middle of a sentence. */
  called: string;
  radius: number;
  /** Its land goes this far up (m over `radius`): a point above it is over no land of it. */
  reach: number;
  /** Height (m over `radius`) of the drawn ground. */
  drawn(n: Vec3): number;
  /** Its frame, Earth-local. */
  frame(pose: EarthPose): Frame;
}
const planet = (id: PlanetId): Ground => ({
  called: PLANETS[id].name, radius: PLANETS[id].radius, reach: PLANET_REACH_M,
  drawn: PLANETS[id].globe.groundAt, frame: (pose) => planetFrame(id, pose),
});
const GROUND: Record<LandWorldId, Ground> = {
  earth: { called: 'the Earth', radius: EARTH_RADIUS, reach: Infinity, drawn: (n) => groundElevationAt(n), frame: () => EARTH_FRAME },
  moon: { called: 'the Moon', radius: MOON_RADIUS, reach: MOON_REACH_M, drawn: moonGroundAt, frame: moonFrame },
  cindra: planet('cindra'),
  verdane: planet('verdane'),
  nivara: planet('nivara'),
};
export const landWorldName = (id: LandWorldId): string => GROUND[id].called;
export const landWorldFrame = (id: LandWorldId, pose: EarthPose = getEarthPose()): Frame => GROUND[id].frame(pose);

/** Metres from the middle of its world to the drawn ground, in a direction of that world's frame. */
export const drawnGroundRadius = (n: Vec3, world: LandWorldId): number => GROUND[world].radius + GROUND[world].drawn(n);

/**
 * How far out (m) the sheets of a world are laid. The Earth's follow its
 * terrain, as they always have. Elsewhere they lie on the bare sphere, since
 * cliffs and crater walls are too steep to number blocks by.
 */
const sheetRadius = (n: Vec3, world: LandWorldId): number =>
  (world === 'earth' ? EARTH_RADIUS + sampleSurfaceLift(n) : GROUND[world].radius);
/** Metres from the middle of its world to the ground as the land grid has it. */
const landRadius = (n: Vec3, world: LandWorldId): number =>
  (world === 'earth' ? sheetRadius(n, world) : drawnGroundRadius(n, world));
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
/** The faces of every world, each in its world's own frame; 0 is the village's. */
export function landFaces(): readonly LandFace[] {
  // On the other worlds the first face looks north. Never change it, as with the village's.
  const north: LandFace = { normal: [0, 1, 0], right: [1, 0, 0], forward: [0, 0, -1] };
  return faces ??= LAND_WORLDS.flatMap((id) => facesRound(id === 'earth' ? getEarthLocalSiteFrame(WORLD_GRID_ORIGIN_ANCHOR) : north));
}

/** Twelve faces, the first one given. */
function facesRound(v: LandFace): LandFace[] {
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
      // Forward points at the first face, as near as the ground allows.
      const d = dot(v.normal, normal);
      const forward = unit([
        v.normal[0] - normal[0] * d, v.normal[1] - normal[1] * d, v.normal[2] - normal[2] * d,
      ]);
      out.push({ normal, forward, right: cross(forward, normal) });
    }
  }
  const under: Vec3 = [-v.normal[0], -v.normal[1], -v.normal[2]];
  out.push({ normal: under, forward: v.forward, right: cross(v.forward, under) });
  return out;
}

/** The world a face is on (a number no face has counts as the Earth's). */
export function landWorldOfFace(face: number): LandWorldId {
  return LAND_WORLDS[Math.floor(face / LAND_FACE_COUNT)] ?? 'earth';
}
/** The world a grid position is on. */
export const landWorldOfTangent = (tx: number): LandWorldId => landWorldOfFace(landFaceOfTangent(tx));
/** The world a block is on. */
export const landWorldOfBlock = (cx: number): LandWorldId => landWorldOfTangent((cx + 0.5) * PLOT_CELL);
/** The middle of a world's first face: the village on the Earth, the north pole elsewhere. */
export const landWorldHome = (world: LandWorldId): Vec3 => landFaces()[LAND_WORLDS.indexOf(world) * LAND_FACE_COUNT].normal;

/** The world whose land is under a point of the scene, and which way it lies there in that world's frame. */
export function landUnder(point: Vec3, pose: EarthPose = getEarthPose()): { world: LandWorldId; n: Vec3 } {
  const p = worldToEarthLocal(point, pose);
  for (const world of LAND_WORLDS) {
    if (world === 'earth') continue;
    const { radius, reach, frame } = GROUND[world];
    const c = toFrame(frame(pose), p);
    if (Math.hypot(...c) < radius + reach) return { world, n: unit(c) };
  }
  return { world: 'earth', n: unit(p) };
}

/** The face a spot belongs to: the one whose middle is nearest. */
export function landFaceAt(n: Vec3, world: LandWorldId = 'earth'): number {
  const all = landFaces();
  const first = LAND_WORLDS.indexOf(world) * LAND_FACE_COUNT;
  let best = first, bestDot = -Infinity;
  for (let i = first; i < first + LAND_FACE_COUNT; i++) {
    const d = dot(n, all[i].normal);
    if (d > bestDot + 1e-12) { best = i; bestDot = d; }
  }
  return best;
}

/** The face a grid position is numbered on (outside 0–59: no such ground). */
export function landFaceOfTangent(tx: number): number {
  return Math.round(tx / FACE_SPAN_M);
}

/** Grid position of `n` as the sheet of `face` numbers it. */
export function tangentOnFace(n: Vec3, face: number): { tx: number; tz: number } {
  const f = landFaces()[face];
  const r = sheetRadius(n, landWorldOfFace(face));
  return { tx: dot(n, f.right) * r + face * FACE_SPAN_M, tz: dot(n, f.forward) * r };
}

/** Grid position (m) of a direction of a world's frame (Earth-local, unless another world is named). */
export function normalToTangent(n: Vec3, world: LandWorldId = 'earth'): { tx: number; tz: number } {
  const face = landFaceAt(n, world);
  const at = tangentOnFace(n, face);
  if (world !== 'earth') return at;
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
  return directionAt(tx, tz, GROUND[landWorldOfTangent(tx)].radius);
}

/** Metres in a straight line between two directions of one world (the Earth, unless named), at sea level. */
export function chordMetres(a: Vec3, b: Vec3, world: LandWorldId = 'earth'): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) * GROUND[world].radius;
}

/** Metres over the ground between two directions of one world. */
export function groundMetres(a: Vec3, b: Vec3, world: LandWorldId): number {
  return Math.acos(Math.max(-1, Math.min(1, dot(a, b)))) * GROUND[world].radius;
}

/** Share of a world's surface its flat sheets come to: each leans away from the ground towards its rim. */
const SHEET_SHARE = 0.9;
/** Blocks there are on a world with no water. */
export const blocksOnWorld = (world: LandWorldId): number =>
  Math.round((4 * Math.PI * GROUND[world].radius ** 2 * SHEET_SHARE) / PLOT_CELL ** 2);

/**
 * Inverse of `normalToTangent`: the point on the visible ground (plus
 * `extraLift` m) at a grid position, in the frame of the world it is on. Anything drawn on the land grid
 * goes through this, so the block a player sees is the block ownership uses.
 */
export function tangentToSurfaceLocal(tx: number, tz: number, extraLift = 0): Vec3 {
  const world = landWorldOfTangent(tx);
  let r = GROUND[world].radius;
  let n = directionAt(tx, tz, r);
  // The radius depends on the terrain at the point, so settle it: at once on
  // the flat, in a few more passes on a beach.
  for (let i = 0; i < 12; i++) {
    const next = sheetRadius(n, world);
    if (Math.abs(next - r) < 1e-4) break;
    r = next;
    n = directionAt(tx, tz, r);
  }
  r = landRadius(n, world) + extraLift;
  return [n[0] * r, n[1] * r, n[2] * r];
}

/** The same point in the scene, whichever world it is on. */
export function gridToWorldPoint(tx: number, tz: number, extraLift = 0, pose: EarthPose = getEarthPose()): Vec3 {
  return earthLocalPointToWorld(fromFrame(GROUND[landWorldOfTangent(tx)].frame(pose), tangentToSurfaceLocal(tx, tz, extraLift)), pose);
}

/** Exact direction of a grid position. */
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
  if (face < 0 || face >= landFaces().length) return false;
  const world = landWorldOfFace(face), { radius } = GROUND[world];
  const x = (cx + 0.5) * PLOT_CELL - face * FACE_SPAN_M, z = (cz + 0.5) * PLOT_CELL;
  if (Math.hypot(x, z) > radius * 0.7) return false;
  // Its middle is on the face, or within half a block's diagonal of it.
  const mid = groundDirection((cx + 0.5) * PLOT_CELL, (cz + 0.5) * PLOT_CELL);
  const all = landFaces();
  return dot(mid, all[face].normal) >= dot(mid, all[landFaceAt(mid, world)].normal) - (1.1 * PLOT_CELL) / radius;
}

/** Is the middle of this block on its own face, so it can be claimed whole? */
export function blockIsWhole(cx: number, cz: number): boolean {
  const mid = groundDirection((cx + 0.5) * PLOT_CELL, (cz + 0.5) * PLOT_CELL);
  return landFaceAt(mid, landWorldOfBlock(cx)) === landFaceOfTangent((cx + 0.5) * PLOT_CELL);
}

const SIDES = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const;

/**
 * Blocks of another face that lie against side (ox, oz) of a block. Empty
 * away from the joins, where the next block is simply (cx + ox, cz + oz).
 */
export function blocksAcrossJoin(cx: number, cz: number, ox: number, oz: number): Cell[] {
  const face = landFaceOfTangent((cx + 0.5) * PLOT_CELL);
  const world = landWorldOfFace(face);
  const at = (out: number, along: number): [number, number] => [
    (cx + 0.5 + ox * (0.5 + out) + oz * along) * PLOT_CELL,
    (cz + 0.5 + oz * (0.5 + out) + ox * along) * PLOT_CELL,
  ];
  // Cheap first look, wide enough for what the terrain can shift.
  if (landFaceAt(tangentDirection(...at(8, 0)), world) === face) return [];
  const found = new Map<string, Cell>();
  for (const along of [0, -0.4, 0.4]) {
    const t = normalToTangent(groundDirection(...at(0.1, along)), world);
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
