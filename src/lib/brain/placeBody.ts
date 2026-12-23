import { getEarthPose, worldDisplacementToEarthLocal, type Vec3 } from './earth';
import type { Body, UqrcPhysics } from './uqrcPhysics';

export type PlacementPhysics = Pick<UqrcPhysics, 'getBody'> & Partial<Pick<UqrcPhysics, 'resetAirborne'>>;

/** Hard-place a body on a new floor; reset both interpolation tracks and grounding. */
export function placeBody(physics: PlacementPhysics, id: string, world: Vec3, footing?: Body['footing']): boolean {
  const body = physics.getBody(id);
  if (!body) return false;
  body.pos = [...world];
  body.prevPos = [...world];
  body.vel = [0, 0, 0];
  const pose = getEarthPose();
  const local = worldDisplacementToEarthLocal(
    [world[0] - pose.center[0], world[1] - pose.center[1], world[2] - pose.center[2]], pose,
  );
  body.local = [...local];
  body.prevLocal = [...local];
  body.footing = footing;
  physics.resetAirborne?.(id);
  return true;
}
