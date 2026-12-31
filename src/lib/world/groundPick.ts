/**
 * Ground picking for held tools.
 *
 * The click catcher for bare ground is a transparent sphere at sea level
 * (EARTH_RADIUS). Land is drawn LAND_LIFT (~6 m) above that, so the point
 * the catcher reports sits metres under the grass the player clicked, and
 * usually more than GROUND_TARGET_REACH_M from the player. The swing then
 * dropped it as "walked away" and hit the air instead.
 *
 * These helpers put the target back on the ground the player sees: they
 * march the click ray down to the drawn terrain (or the sea surface), and
 * build the same `surface` / `shell` targets the catcher used to build.
 */
import { EARTH_RADIUS, getEarthPose, quatRotate, type EarthPose, type Vec3 } from '@/lib/brain/earth';
import { groundElevationAt } from '@/lib/brain/groundHeight';
import { waterLevelAt } from '@/lib/brain/waterLevel';
import { emberWaterDepthAt } from '@/lib/brain/emberIsle/emberWater';
import { pondDepthAt } from '@/lib/brain/nature/pondCarve';
import { sampleSurfaceClass } from '@/lib/brain/surfaceClass';
import { isBeachAt } from '@/lib/brain/beach';
import { getVolcanoOrgan, SHARED_VOLCANO_ANCHOR_ID } from '@/lib/brain/volcanoOrgan';
import { getCarvedCell, getCarvedDepth, hydrateCarvedCells, listCarvedCells, shellAtDepth } from '@/lib/world/carvedCellsStore';
import { drawnGroundRadius, landWorldFrame, type LandWorldId } from '@/lib/brain/worldGround';
import { toFrame, worldToEarthLocal } from '@/lib/brain/footing';
import { digSpotAt } from '@/lib/world/digPit';
import type { ToolTarget } from '@/lib/world/toolTargets';

/** Metres above sea level of what a tool lands on: the ground, or the water over it. */
function surfaceElevationAt(localN: Vec3): number {
  return Math.max(groundElevationAt(localN), waterLevelAt(localN));
}

function toLocal(p: Vec3, pose: EarthPose): { n: Vec3; r: number } {
  const l = quatRotate(pose.invSpinQuat, [p[0] - pose.center[0], p[1] - pose.center[1], p[2] - pose.center[2]]);
  const r = Math.hypot(l[0], l[1], l[2]) || 1;
  return { n: [l[0] / r, l[1] / r, l[2] / r], r };
}

/** Height (m) of a world point above the drawn ground or sea there. */
function heightAboveSurface(p: Vec3, pose: EarthPose, world: LandWorldId): number {
  if (world !== 'earth') {
    const c = toFrame(landWorldFrame(world, pose), worldToEarthLocal(p, pose));
    const r = Math.hypot(c[0], c[1], c[2]) || 1;
    return r - drawnGroundRadius([c[0] / r, c[1] / r, c[2] / r], world);
  }
  const { n, r } = toLocal(p, pose);
  return r - (EARTH_RADIUS + surfaceElevationAt(n));
}

/**
 * First point where a world-space ray meets the drawn ground (or the sea
 * surface), within `maxDist` metres. Null when it never does, or when the
 * ray starts underground. It looks at the Earth's ground unless another
 * world is named.
 */
export function rayHitGround(
  origin: Vec3, dir: Vec3, maxDist: number, pose: EarthPose = getEarthPose(), world: LandWorldId = 'earth',
): Vec3 | null {
  const len = Math.hypot(dir[0], dir[1], dir[2]);
  if (!(len > 0) || !(maxDist > 0)) return null;
  const d: Vec3 = [dir[0] / len, dir[1] / len, dir[2] / len];
  const at = (t: number): Vec3 => [origin[0] + d[0] * t, origin[1] + d[1] * t, origin[2] + d[2] * t];

  let prevT = 0;
  let h = heightAboveSurface(origin, pose, world);
  if (!(h > 0)) return null;
  let t = 0;
  for (let i = 0; i < 4000 && t < maxDist; i++) {
    // Step by a fraction of the height above the ground: big strides high
    // up, fine ones near the grass, so slopes are not stepped through.
    t = Math.min(maxDist, t + Math.min(5, Math.max(0.15, h * 0.5)));
    h = heightAboveSurface(at(t), pose, world);
    if (h <= 0) {
      let lo = prevT;
      let hi = t;
      for (let k = 0; k < 20; k++) {
        const mid = (lo + hi) / 2;
        if (heightAboveSurface(at(mid), pose, world) > 0) lo = mid;
        else hi = mid;
      }
      return at(hi);
    }
    prevT = t;
  }
  return null;
}

/**
 * True where water really stands: the pond, the water on Ember's Brew, or sea ground that lies under
 * the tide. The sea's surface class also covers dry sand above the waterline.
 */
export function isWaterAt(localN: Vec3): boolean {
  if (pondDepthAt(localN) > 0 || emberWaterDepthAt(localN) > 0) return true;
  const surface = sampleSurfaceClass(localN);
  return (surface === 'ocean' || surface === 'shore') && waterLevelAt(localN) > groundElevationAt(localN);
}

/** World point on the drawn ground (or sea) straight below/above `p`. */
export function projectToGround(p: Vec3, pose: EarthPose = getEarthPose()): Vec3 {
  const { n } = toLocal(p, pose);
  const r = EARTH_RADIUS + surfaceElevationAt(n);
  const w = quatRotate(pose.spinQuat, n);
  return [pose.center[0] + w[0] * r, pose.center[1] + w[1] * r, pose.center[2] + w[2] * r];
}

/**
 * The tool target for a world point on the ground: a water/beach
 * `surface`, or a diggable Earth `shell` resolved down to the pit floor.
 */
export function groundToolTargetAt(
  hit: Vec3,
  pose: EarthPose = getEarthPose(),
): Extract<ToolTarget, { kind: 'surface' | 'shell' }> {
  const { n: local } = toLocal(hit, pose);
  const surfaceClass = sampleSurfaceClass(local);
  const beach = isBeachAt(local, getVolcanoOrgan(SHARED_VOLCANO_ANCHOR_ID));
  const pond = pondDepthAt(local) > 0;
  const isWater = pond || beach || surfaceClass === 'ocean' || surfaceClass === 'shore';
  if (isWater) {
    return {
      kind: 'surface',
      id: `surface:water:${hit.map((v) => v.toFixed(2)).join(':')}`,
      label: pond ? 'Pond · water' : beach ? (isWaterAt(local) ? 'Beach · scoop water, dig sand for salt' : 'Beach · dig sand for salt') : surfaceClass === 'shore' ? 'Shore · water' : 'Water surface',
      surfaceKind: 'water',
      point: hit,
    };
  }
  // Bare ground resolves all the way down to an Earth shell so the
  // sculpting predicate can answer "what am I digging through?".
  hydrateCarvedCells();
  // One hole to a land block, in its middle, so it always fits the claim.
  const spot = digSpotAt(local);
  return shellTarget(spot.cellKey, spot.normal, hit, getCarvedDepth(spot.cellKey));
}

function shellTarget(cellKey: string, normal: Vec3, point: Vec3, depth: number): Extract<ToolTarget, { kind: 'shell' }> {
  const shell = shellAtDepth(depth);
  return {
    kind: 'shell',
    id: `shell:${cellKey}`,
    label: shell ? `${shell.label} (n=${shell.n}) · ${depth.toFixed(1)} m` : `Ground · ${depth.toFixed(1)} m`,
    point,
    localNormal: normal,
    cellKey,
    depth,
    shellId: shell?.id ?? 'grass',
  };
}

/** The floor of an open pit, for a player standing on it. Null when there is no such pit. */
export function pitFloorTarget(
  cellKey: string,
  pose: EarthPose = getEarthPose(),
): Extract<ToolTarget, { kind: 'shell' }> | null {
  const cell = getCarvedCell(cellKey);
  if (!cell) return null;
  const depth = getCarvedDepth(cellKey);
  const r = EARTH_RADIUS + groundElevationAt(cell.normal) - depth;
  const w = quatRotate(pose.spinQuat, cell.normal);
  const floor: Vec3 = [pose.center[0] + w[0] * r, pose.center[1] + w[1] * r, pose.center[2] + w[2] * r];
  return shellTarget(cellKey, cell.normal, floor, depth);
}

/**
 * The open pit whose drawn hole is nearest a world point, within `maxDist`
 * metres. A pit is drawn around the spot that was dug, not around the
 * centre of its dig cell, so a player standing in the hole can be in the
 * next cell over: this finds the pit by where the player sees it.
 */
export function nearestPitTarget(
  p: Vec3,
  maxDist: number,
  pose: EarthPose = getEarthPose(),
): Extract<ToolTarget, { kind: 'shell' }> | null {
  hydrateCarvedCells();
  const here = projectToGround(p, pose);
  let best: { key: string; normal: Vec3; point: Vec3; depth: number; d: number } | null = null;
  for (const cell of listCarvedCells()) {
    const depth = getCarvedDepth(cell.cellKey);
    if (!(depth > 0)) continue;
    const w = quatRotate(pose.spinQuat, cell.normal);
    const rim = projectToGround([pose.center[0] + w[0] * EARTH_RADIUS, pose.center[1] + w[1] * EARTH_RADIUS, pose.center[2] + w[2] * EARTH_RADIUS], pose);
    const d = Math.hypot(rim[0] - here[0], rim[1] - here[1], rim[2] - here[2]);
    if (!(d <= maxDist) || (best && d >= best.d)) continue;
    best = { key: cell.cellKey, normal: cell.normal, point: rim, depth, d };
  }
  if (!best) return null;
  return shellTarget(best.key, best.normal, best.point, best.depth);
}
