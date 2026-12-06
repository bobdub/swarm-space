import {
  getEarthPose,
  quatRotate,
  STRUCTURE_SHELL_RADIUS,
  type EarthPose,
} from './earth';
import { sampleSurfaceLift } from './surfaceProfile';

type Vec3 = [number, number, number];

/** Small lift so the doorway base never z-fights the ground polygons. */
const PORTAL_SURFACE_CLEARANCE = 0.05;

/** Radius of the visible ground (land is lifted, ocean is not) along a
 *  unit Earth-local direction. */
export function portalSurfaceRadius(localDir: Vec3): number {
  return STRUCTURE_SHELL_RADIUS + sampleSurfaceLift(localDir) + PORTAL_SURFACE_CLEARANCE;
}

/**
 * Resolve where a portal's doorway base sits in world space right now.
 *
 * Portals used to be snapped to the bare EARTH_RADIUS sphere, which is
 * several metres *below* the lifted land surface. The ring and membrane
 * were therefore buried and only the floating HTML label showed. We now
 * always re-project the stored direction onto the visible ground, which
 * also rescues portals that were saved at the old (buried) radius.
 */
export function resolvePortalWorldPos(
  portal: { localPos?: Vec3; pos: Vec3 },
  pose: EarthPose = getEarthPose(),
): Vec3 {
  let local: Vec3;
  if (portal.localPos) {
    local = portal.localPos;
  } else {
    const w = quatRotate(pose.invSpinQuat, [
      portal.pos[0] - pose.center[0],
      portal.pos[1] - pose.center[1],
      portal.pos[2] - pose.center[2],
    ]);
    local = [w[0], w[1], w[2]];
  }
  const len = Math.hypot(local[0], local[1], local[2]) || 1;
  const dir: Vec3 = [local[0] / len, local[1] / len, local[2] / len];
  const r = portalSurfaceRadius(dir);
  const w = quatRotate(pose.spinQuat, dir);
  return [
    pose.center[0] + w[0] * r,
    pose.center[1] + w[1] * r,
    pose.center[2] + w[2] * r,
  ];
}
