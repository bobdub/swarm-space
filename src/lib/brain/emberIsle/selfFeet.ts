import { BODY_CENTER_HEIGHT, EARTH_RADIUS, getEarthPose, worldPosToLocalNormal, type Vec3 } from '../earth';
import { getBrainPhysics } from '../uqrcPhysics';

/** Where the player stands on the Earth: the ground's up there, and how high their feet are (m). */
export function selfFeet(selfId?: string): { normal: Vec3; elevation: number } | null {
  if (!selfId) return null;
  const physics = getBrainPhysics();
  const pos = physics.getBodyRenderPos(selfId) ?? physics.getBody(selfId)?.pos;
  if (!pos) return null;
  const pose = getEarthPose(), [x, y, z] = [pos[0], pos[1], pos[2]];
  const far = Math.hypot(x - pose.center[0], y - pose.center[1], z - pose.center[2]);
  return { normal: worldPosToLocalNormal([x, y, z], pose) as Vec3, elevation: far - EARTH_RADIUS - BODY_CENTER_HEIGHT };
}
