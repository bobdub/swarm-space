/**
 * structureFrame — where a building stands on its world and which way it
 * faces, as pure maths in that world's own frame (Earth-local on the Earth), shared by the ghost, the finished
 * building, its walls and the placement rules.
 */
import { EARTH_RADIUS, type Vec3 } from '@/lib/brain/earth';
import { drawnGroundRadius, groundOver, type LandWorldId } from '@/lib/brain/worldGround';
import { CELL } from '@/lib/world/buildGrid';
import { landFrameAt, normalToTangent, tangentToSurfaceLocal } from '@/lib/world/landGrid';
import { FLOOR_RISE_M, type BuildingShape } from '@/lib/world/structureShape';

/** Site frame of a building: `forward` points to its back wall. */
export interface StructureFrame {
  normal: Vec3; right: Vec3; forward: Vec3;
  /** The world it is on, when that is not the Earth. */
  world?: LandWorldId;
  /**
   * How far (m) its ground is from the middle of that world, so that metres
   * along the site are metres on the ground: the hills of a small world are a
   * fair part of its radius. The Earth's radius when left out.
   */
  radius?: number;
}

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0],
];
function unit(v: Vec3): Vec3 {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}

/**
 * The frame at `normal` turned by `yaw`. Yaw 0 is the frame every placement
 * is anchored with (`placementController.deriveLocalFrame`), and a positive
 * yaw turns the way the block frame's +Y rotation does.
 */
export function structureFrame(normal: Vec3, yaw: number, world: LandWorldId = 'earth'): StructureFrame {
  const ref: Vec3 = Math.abs(normal[1]) < 0.95 ? [0, 1, 0] : [1, 0, 0];
  const right0 = unit(cross(ref, normal));
  const fwd0 = cross(normal, right0);
  const c = Math.cos(yaw), s = Math.sin(yaw);
  // Block frame: +x = −right0, +z = fwd0. Rotating by yaw sends +z to s·x + c·z.
  const forward: Vec3 = [
    c * fwd0[0] - s * right0[0], c * fwd0[1] - s * right0[1], c * fwd0[2] - s * right0[2],
  ];
  const away = world === 'earth' ? null : { world, radius: drawnGroundRadius(normal, world) };
  return { normal, forward, right: cross(forward, normal), ...away };
}

/** The yaw at `normal` that makes a building's `forward` point along `dir`. */
export function yawFacing(normal: Vec3, dir: Vec3): number {
  const base = structureFrame(normal, 0);
  return Math.atan2(-dot(dir, base.right), dot(dir, base.forward));
}

/** The yaw at `normal` that squares a building up with the land grid, nearest `yaw`. */
export function gridAlignedYaw(normal: Vec3, yaw: number, world: LandWorldId = 'earth'): number {
  const grid = landFrameAt(normal, world);
  const zero = yawFacing(normal, grid.forward);
  const quarter = Math.PI / 2;
  return zero + Math.round((yaw - zero) / quarter) * quarter;
}

/**
 * How a single built piece stands at `dir`, turned by the player's `yaw`, and
 * the yaw to save with it. On the Earth it keeps the frame placements always
 * had. Elsewhere it squares up with the land blocks and its turn is in the
 * frame, so what is drawn, ruled on and fenced round is the same thing.
 */
export function pieceFrame(dir: Vec3, yaw: number, world: LandWorldId): { frame: StructureFrame; yaw: number } {
  if (world === 'earth') return { frame: structureFrame(dir, 0), yaw };
  return { frame: structureFrame(dir, yawFacing(dir, landFrameAt(dir, world).forward) + yaw, world), yaw: 0 };
}

/** The player's turn of a piece saved by `pieceFrame`, to go on from when it is moved. */
export function pieceTurn(p: { localNormal?: Vec3; localForward?: Vec3; yaw: number; world?: LandWorldId }): number {
  if (!p.world || p.world === 'earth' || !p.localNormal || !p.localForward) return p.yaw;
  return wrapped(
    p.yaw + yawFacing(p.localNormal, p.localForward) - yawFacing(p.localNormal, landFrameAt(p.localNormal, p.world).forward),
  );
}

/** Unit normal of the site point (r, f), in the frame of the site's world. */
export function siteToNormal(frame: StructureFrame, r: number, f: number): Vec3 {
  const { normal: n, right: x, forward: z, radius: R = EARTH_RADIUS } = frame;
  return unit([
    n[0] * R + x[0] * r + z[0] * f,
    n[1] * R + x[1] * r + z[1] * f,
    n[2] * R + x[2] * r + z[2] * f,
  ]);
}

/** Site position of a unit normal, or null when nowhere near. */
export function normalToSite(frame: StructureFrame, n: Vec3): { r: number; f: number } | null {
  const up = dot(n, frame.normal);
  if (up < 0.99) return null;
  const k = (frame.radius ?? EARTH_RADIUS) / up;
  return { r: dot(n, frame.right) * k, f: dot(n, frame.forward) * k };
}

/**
 * The nearest spot where a building's walls line up with the land blocks:
 * an odd number of blocks across centres on a block, an even number on a
 * grid corner. `yaw` must already be grid aligned.
 */
export function snapStructureDir(dir: Vec3, yaw: number, shape: BuildingShape, world: LandWorldId = 'earth'): Vec3 {
  const grid = landFrameAt(dir, world);
  const { tx, tz } = normalToTangent(dir, world);
  const fwd = structureFrame(dir, yaw).forward;
  const alongZ = Math.abs(dot(fwd, grid.forward)) >= Math.abs(dot(fwd, grid.right));
  const sizeX = 2 * (alongZ ? shape.halfW : shape.halfD);
  const sizeZ = 2 * (alongZ ? shape.halfD : shape.halfW);
  const snap = (v: number, size: number) => {
    const blocks = Math.ceil(size / CELL - 1e-6);
    const off = blocks % 2 === 1 ? 0.5 : 0;
    return (Math.round(v / CELL - off) + off) * CELL;
  };
  return unit(tangentToSurfaceLocal(snap(tx, sizeX), snap(tz, sizeZ)));
}

/** A piece's two sides (m), and one that stands: where it is and which way it faces. */
interface Sides { width: number; depth: number }
export interface StandingPiece { normal: Vec3; forward: Vec3; size: Sides }

/** Pieces this near (m) are built on to: a new one keeps their lines. */
const JOIN_REACH_M = CELL * 4;
const onQuarter = (turn: number) => Math.abs(turn / (Math.PI / 2) - Math.round(turn / (Math.PI / 2))) < 0.01;
const wrapped = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/**
 * How far (m) a square-set piece stands from the middle of its square, along
 * the grid's right and forward: a wall stands on the line, half a square out.
 */
function offMiddle(size: Sides, turn: number): { r: number; f: number } {
  const across = Math.abs(Math.round(turn / (Math.PI / 2))) % 2 === 1;
  const [r, f] = across ? [size.depth, size.width] : [size.width, size.depth];
  const thin = (side: number, other: number) => (side < other * 0.4 ? CELL / 2 : 0);
  return { r: thin(r, f), f: thin(f, r) };
}

/**
 * The nearest spot off the Earth where a single piece fits: in the middle of a
 * square or, for a wall, on its line. The squares are the land's blocks, but
 * those are up to 3.25 m wide out there and a wall is 2.5 m long. So beside
 * something already built they are its own, and what is built closes up.
 */
export function snapPieceDir(
  dir: Vec3, yaw: number, size: Sides, world: LandWorldId, near: readonly StandingPiece[] = [],
): Vec3 {
  const mine = onQuarter(yaw) ? offMiddle(size, yaw) : { r: 0, f: 0 };
  const step = (v: number, base: number) => Math.round((v - base) / CELL) * CELL + base;
  const least = Math.cos(JOIN_REACH_M / drawnGroundRadius(dir, world));
  for (const p of [...near].filter((o) => dot(o.normal, dir) > least).sort((a, b) => dot(b.normal, dir) - dot(a.normal, dir))) {
    const { frame } = pieceFrame(p.normal, 0, world);
    const turn = yawFacing(p.normal, p.forward) - yawFacing(p.normal, frame.forward);
    const at = onQuarter(turn) ? normalToSite(frame, dir) : null;
    if (!at) continue;
    const theirs = offMiddle(p.size, turn);
    return siteToNormal(frame, step(at.r, theirs.r + mine.r), step(at.f, theirs.f + mine.f));
  }
  const { tx, tz } = normalToTangent(dir, world);
  return unit(tangentToSurfaceLocal(step(tx, CELL / 2 + mine.r), step(tz, CELL / 2 + mine.f)));
}

type Laid = { frame: Pick<StructureFrame, 'normal' | 'forward' | 'radius'>; size: Sides };

/** A slab or wall is made a little short of its square; it is laid as if it filled it. */
const laid = ({ width, depth }: Sides): Sides => ({ width: width >= 1.5 ? Math.max(width, CELL) : width, depth: depth >= 1.5 ? Math.max(depth, CELL) : depth });

/** Does one square-set piece lie over a fair part (nearly half) of the smaller of the two? */
export function piecesOverlap(a: Laid, b: Laid): boolean {
  const { normal, forward } = a.frame;
  const mine = laid(a.size), theirs = laid(b.size);
  const frame: StructureFrame = { normal, forward, right: cross(forward, normal), radius: a.frame.radius };
  const at = normalToSite(frame, b.frame.normal);
  if (!at) return false;
  // How much of b's width and depth runs along a's.
  const along = Math.abs(dot(b.frame.forward, forward));
  const across = Math.abs(dot(b.frame.forward, frame.right));
  const bw = (theirs.width * along + theirs.depth * across) / 2;
  const bd = (theirs.width * across + theirs.depth * along) / 2;
  const aw = mine.width / 2, ad = mine.depth / 2;
  const w = Math.min(aw, at.r + bw) - Math.max(-aw, at.r - bw);
  const d = Math.min(ad, at.f + bd) - Math.max(-ad, at.f - bd);
  return w > 0 && d > 0 && w * d > 0.4 * Math.min(mine.width * mine.depth, theirs.width * theirs.depth);
}

/**
 * How far the flat floor stands above the planet's curve at (r, f): 7 cm in
 * the corners of a bar. Feet and furniture follow the drawn floor.
 */
export function floorBulge(r: number, f: number, radius: number = EARTH_RADIUS): number {
  return (r * r + f * f) / (2 * radius);
}

export interface GroundFit {
  /** Elevation (m above sea level, or over the world's radius) of the finished floor. */
  floor: number;
  /** Ground elevation at the middle, where the block's origin stands. */
  centre: number;
  /** Lowest ground under the walls. */
  low: number;
  /** Highest minus lowest ground under the building. */
  drop: number;
  /** How far the step ramp runs out of the door, and the ground at its foot. */
  rampLen: number;
  rampFoot: number;
}

/** Sit the building on its ground: a level floor clear of the highest point. */
export function fitToGround(frame: StructureFrame, s: BuildingShape): GroundFit {
  const ground = (n: Vec3) => groundOver(n, frame.world ?? 'earth');
  let low = Infinity, high = -Infinity;
  const nr = Math.max(4, Math.ceil(s.halfW)), nf = Math.max(4, Math.ceil(s.halfD));
  for (let i = 0; i <= nr; i++) {
    for (let j = 0; j <= nf; j++) {
      const e = ground(siteToNormal(frame, -s.halfW + (2 * s.halfW * i) / nr, -s.halfD + (2 * s.halfD * j) / nf));
      if (e < low) low = e;
      if (e > high) high = e;
    }
  }
  const floor = high + FLOOR_RISE_M;
  const at = (out: number) => ground(siteToNormal(frame, 0, -s.halfD - out));
  // One metre of ramp for each 40 cm of height, but never a bare edge.
  let rampLen = 0.8;
  for (let i = 0; i < 3; i++) rampLen = Math.min(6, Math.max(0.8, (floor - at(rampLen)) / 0.4));
  return {
    floor, low, drop: high - low,
    centre: ground(frame.normal),
    rampLen, rampFoot: at(rampLen),
  };
}
