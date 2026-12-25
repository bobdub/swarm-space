/** Where a drop would land: under the player's feet, in the turning frame of the world they stand on. */
import { getEarthPose, type Vec3 } from '@/lib/brain/earth';
import { BODY_LIFT_M } from '@/lib/brain/footing';
import { isSwimmingAt } from '@/lib/brain/groundHeight';
import { getBrainPhysics } from '@/lib/brain/uqrcPhysics';
import { drawnGroundRadius, landUnder, worldRadius } from '@/lib/brain/worldGround';
import { getRaven } from '@/lib/raven/ship/flight';
import { MAX_DROP_LIFT, type DropBody } from './records';

/** Feet this close to the ground (m) are on it. */
const ON_GROUND_M = 0.5;

export function dropSpot(selfId: string | undefined): Pick<DropBody, 'world' | 'dir' | 'lift'> {
  const body = selfId ? getBrainPhysics().getBody(selfId) : undefined;
  if (!body) throw new Error('Walk into the world first, then drop.');
  if (getRaven()?.aboard()) throw new Error('Step off The Raven to drop something: a drop stays where it lies.');
  const { world, n, r } = landUnder([body.pos[0], body.pos[1], body.pos[2]] as Vec3, getEarthPose());
  const feet = r - BODY_LIFT_M;
  if (world === 'earth' && isSwimmingAt(n, feet - worldRadius(world))) throw new Error('Come ashore to drop something.');
  const over = feet - drawnGroundRadius(n, world);
  if (over > MAX_DROP_LIFT) throw new Error('You are too high up. Come down to drop something.');
  return { world, dir: n, lift: over > ON_GROUND_M ? over : 0 };
}
