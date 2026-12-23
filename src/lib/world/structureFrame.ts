/**
 * structureFrame — where a building stands on the planet and which way it
 * faces, as pure Earth-local maths shared by the ghost, the finished
 * building, its walls and the placement rules.
 */
import { EARTH_RADIUS, getEarthLocalSiteFrame, type Vec3 } from '@/lib/brain/earth';
import { groundElevationAt } from '@/lib/brain/groundHeight';
import { CELL, WORLD_GRID_ORIGIN_ANCHOR } from '@/lib/world/buildGrid';
import { tangentToSurfaceLocal } from '@/lib/world/landPermissions';
import { FLOOR_RISE_M, type BuildingShape } from '@/lib/world/structureShape';

/** Site frame of a building: `forward` points to its back wall. */
export interface StructureFrame { normal: Vec3; right: Vec3; forward: Vec3 }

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
export function structureFrame(normal: Vec3, yaw: number): StructureFrame {
  const ref: Vec3 = Math.abs(normal[1]) < 0.95 ? [0, 1, 0] : [1, 0, 0];
  const right0 = unit(cross(ref, normal));
  const fwd0 = cross(normal, right0);
  const c = Math.cos(yaw), s = Math.sin(yaw);
  // Block frame: +x = −right0, +z = fwd0. Rotating by yaw sends +z to s·x + c·z.
  const forward: Vec3 = [
    c * fwd0[0] - s * right0[0], c * fwd0[1] - s * right0[1], c * fwd0[2] - s * right0[2],
  ];
  return { normal, forward, right: cross(forward, normal) };
}

/** The yaw at `normal` that makes a building's `forward` point along `dir` (Earth-local). */
export function yawFacing(normal: Vec3, dir: Vec3): number {
  const base = structureFrame(normal, 0);
  return Math.atan2(-dot(dir, base.right), dot(dir, base.forward));
}

/** The yaw at `normal` that squares a building up with the land grid, nearest `yaw`. */
export function gridAlignedYaw(normal: Vec3, yaw: number): number {
  const grid = getEarthLocalSiteFrame(WORLD_GRID_ORIGIN_ANCHOR);
  if (dot(normal, grid.normal) <= 0.05) return yaw;
  const zero = yawFacing(normal, grid.forward);
  const quarter = Math.PI / 2;
  return zero + Math.round((yaw - zero) / quarter) * quarter;
}

/** Earth-local unit normal of the site point (r, f). */
export function siteToNormal(frame: StructureFrame, r: number, f: number): Vec3 {
  const { normal: n, right: x, forward: z } = frame;
  return unit([
    n[0] * EARTH_RADIUS + x[0] * r + z[0] * f,
    n[1] * EARTH_RADIUS + x[1] * r + z[1] * f,
    n[2] * EARTH_RADIUS + x[2] * r + z[2] * f,
  ]);
}

/** Site position of an Earth-local unit normal, or null when nowhere near. */
export function normalToSite(frame: StructureFrame, n: Vec3): { r: number; f: number } | null {
  const up = dot(n, frame.normal);
  if (up < 0.99) return null;
  const k = EARTH_RADIUS / up;
  return { r: dot(n, frame.right) * k, f: dot(n, frame.forward) * k };
}

/** Coordinates of an Earth-local direction on the land grid (metres). */
export function normalToTangent(n: Vec3): { tx: number; tz: number } {
  const grid = getEarthLocalSiteFrame(WORLD_GRID_ORIGIN_ANCHOR);
  const r = EARTH_RADIUS + Math.max(0, groundElevationAt(n));
  return { tx: dot(n, grid.right) * r, tz: dot(n, grid.forward) * r };
}

/**
 * The nearest spot where a building's walls line up with the land blocks:
 * an odd number of blocks across centres on a block, an even number on a
 * grid corner. `yaw` must already be grid aligned.
 */
export function snapStructureDir(dir: Vec3, yaw: number, shape: BuildingShape): Vec3 {
  const grid = getEarthLocalSiteFrame(WORLD_GRID_ORIGIN_ANCHOR);
  if (dot(dir, grid.normal) <= 0.05) return dir; // the land grid covers one side of the planet
  const { tx, tz } = normalToTangent(dir);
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

/**
 * How far the flat floor stands above the planet's curve at (r, f): 7 cm in
 * the corners of a bar. Feet and furniture follow the drawn floor.
 */
export function floorBulge(r: number, f: number): number {
  return (r * r + f * f) / (2 * EARTH_RADIUS);
}

export interface GroundFit {
  /** Elevation (m above sea level) of the finished floor. */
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
  let low = Infinity, high = -Infinity;
  const nr = Math.max(4, Math.ceil(s.halfW)), nf = Math.max(4, Math.ceil(s.halfD));
  for (let i = 0; i <= nr; i++) {
    for (let j = 0; j <= nf; j++) {
      const e = groundElevationAt(siteToNormal(frame, -s.halfW + (2 * s.halfW * i) / nr, -s.halfD + (2 * s.halfD * j) / nf));
      if (e < low) low = e;
      if (e > high) high = e;
    }
  }
  const floor = high + FLOOR_RISE_M;
  const at = (out: number) => groundElevationAt(siteToNormal(frame, 0, -s.halfD - out));
  // One metre of ramp for each 40 cm of height, but never a bare edge.
  let rampLen = 0.8;
  for (let i = 0; i < 3; i++) rampLen = Math.min(6, Math.max(0.8, (floor - at(rampLen)) / 0.4));
  return {
    floor, low, drop: high - low,
    centre: groundElevationAt(frame.normal),
    rampLen, rampFoot: at(rampLen),
  };
}
