import type { Vec3 } from '@/lib/brain/earth';
import { getBrainPhysics } from '@/lib/brain/uqrcPhysics';
import { landUnder, landWorldName } from '@/lib/world/landGrid';

/**
 * Why this player can't build where they are, or null on the Earth. Pieces
 * are kept by their place on the Earth, so one put down on the Moon or a
 * planet would turn up on the Earth's ground below instead.
 */
export function offEarthBuildReason(playerId: string | undefined): string | null {
  const body = playerId ? getBrainPhysics().getBody(playerId) : undefined;
  if (!body) return null;
  const { world } = landUnder(body.pos as Vec3);
  return world === 'earth' ? null : `Nothing can be built or put down on ${landWorldName(world)} yet. You can own land here.`;
}
