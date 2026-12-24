/**
 * landPermissions — world-space façade over the land-plot gate.
 *
 * Every world mutation (place, move, delete, decorate, sculpt, dig)
 * routes its hit point through `canBuildAtWorldPoint` so ownership is
 * enforced in exactly one place instead of being re-derived per call
 * site. Fails OPEN on math errors — a broken frame must never brick
 * building.
 */
import { EARTH_RADIUS, getEarthPose, worldDisplacementToEarthLocal, type Vec3 } from '@/lib/brain/earth';
import { canBuildAtTangent, getPlotAtCell, plotKind, tangentToCell, type LandPlot } from '@/lib/world/landPlots';
import { PIT_RADIUS_M } from '@/lib/world/pitSize';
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

const CLAIM_TO_DIG = 'Claim this block with the Boundary Marker to dig here.';

/** The centre of a hole and eight points round its edge, as Earth-local directions. */
function holeOutline(centre: Vec3): Vec3[] {
  const l = Math.hypot(centre[0], centre[1], centre[2]);
  const n: Vec3 = [centre[0] / l, centre[1] / l, centre[2] / l];
  const ref: Vec3 = Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const a: Vec3 = [n[1] * ref[2] - n[2] * ref[1], n[2] * ref[0] - n[0] * ref[2], n[0] * ref[1] - n[1] * ref[0]];
  const al = Math.hypot(a[0], a[1], a[2]);
  const e1: Vec3 = [a[0] / al, a[1] / al, a[2] / al];
  const e2: Vec3 = [n[1] * e1[2] - n[2] * e1[1], n[2] * e1[0] - n[0] * e1[2], n[0] * e1[1] - n[1] * e1[0]];
  const r = PIT_RADIUS_M / EARTH_RADIUS;
  const out: Vec3[] = [n];
  for (let i = 0; i < 8; i++) {
    const c = Math.cos((i * Math.PI) / 4) * r;
    const s = Math.sin((i * Math.PI) / 4) * r;
    const p: Vec3 = [n[0] + e1[0] * c + e2[0] * s, n[1] + e1[1] * c + e2[1] * s, n[2] + e1[2] * c + e2[2] * s];
    const pl = Math.hypot(p[0], p[1], p[2]);
    out.push([p[0] / pl, p[1] / pl, p[2] / pl]);
  }
  return out;
}

/**
 * May this player dig (or fill) the hole centred here? Only on their own
 * claimed land, edge and all. Unlike building, this fails CLOSED: no
 * player, no position, unclaimed or public ground all refuse.
 */
export function canDigAtNormal(centre: Vec3, actorId: string | undefined): PlotPermission {
  if (!actorId) return { ok: false, reason: CLAIM_TO_DIG };
  try {
    for (const p of holeOutline(centre)) {
      const t = normalToTangent(p);
      if (!Number.isFinite(t.tx) || !Number.isFinite(t.tz)) return { ok: false, reason: CLAIM_TO_DIG };
      const { cx, cz } = tangentToCell(t.tx, t.tz);
      const plot = getPlotAtCell(cx, cz);
      if (!plot) return { ok: false, reason: CLAIM_TO_DIG };
      if (plotKind(plot) === 'commons') return { ok: false, reason: 'This is public land. Nobody can dig here.', plot };
      if (plot.ownerId !== actorId) return { ok: false, reason: 'This land belongs to another player.', plot };
    }
    return { ok: true };
  } catch {
    return { ok: false, reason: CLAIM_TO_DIG };
  }
}
