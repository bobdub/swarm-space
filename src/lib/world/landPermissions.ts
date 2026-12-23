/**
 * landPermissions — world-space façade over the land-plot gate.
 *
 * Every world mutation (place, move, delete, decorate, sculpt, dig)
 * routes its hit point through `canBuildAtWorldPoint` so ownership is
 * enforced in exactly one place instead of being re-derived per call
 * site. Fails OPEN on math errors — a broken frame must never brick
 * building.
 */
import { getEarthPose, worldDisplacementToEarthLocal, type Vec3 } from '@/lib/brain/earth';
import { canBuildAtTangent, plotKind, type LandPlot } from '@/lib/world/landPlots';
import { normalToTangent } from '@/lib/world/landGrid';
import { isDev } from '@/lib/world/devRoles';

export interface PlotPermission {
  ok: boolean;
  reason?: string;
  plot?: LandPlot;
}

/**
 * The land-grid position under a world point. Straight down, so a point on
 * top of a wall belongs to the block the wall stands on.
 */
export function worldPointToTangent(point: Vec3): { tx: number; tz: number } | null {
  try {
    const pose = getEarthPose();
    const local = worldDisplacementToEarthLocal([
      point[0] - pose.center[0],
      point[1] - pose.center[1],
      point[2] - pose.center[2],
    ], pose);
    const l = Math.hypot(local[0], local[1], local[2]) || 1;
    const t = normalToTangent([local[0] / l, local[1] / l, local[2] / l]);
    return Number.isFinite(t.tx) && Number.isFinite(t.tz) ? t : null;
  } catch {
    return null;
  }
}

/** Ownership gate for a world-space point. */
export function canBuildAtWorldPoint(point: Vec3, actorId: string): PlotPermission {
  const t = worldPointToTangent(point);
  if (!t) return { ok: true };
  return canBuildAtTangent(t.tx, t.tz, actorId, { isDev: isDev(actorId) });
}

/**
 * May someone take away or pick up a piece of their own here? As building,
 * except that public ground lets them: a piece placed before the ground
 * became public must not be stuck there. The caller checks whose piece it is.
 */
export function canClearAtWorldPoint(point: Vec3, actorId: string): PlotPermission {
  const perm = canBuildAtWorldPoint(point, actorId);
  return perm.plot && plotKind(perm.plot) === 'commons' ? { ...perm, ok: true } : perm;
}
