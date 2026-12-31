/**
 * unicycleParking: a player has one unicycle. Getting off leaves it standing
 * there, and taking it from the builder brings that same one, so they never
 * pile up around the village.
 */
import { isUnicycle } from '@/lib/brain/unicycle';
import { buildOwnerId } from '@/lib/world/buildOwnership';
import { listPlacements, removeLocalPlacement } from '@/lib/world/worldPlacementsStore';

/** Take away every unicycle this player left standing, but `keep`. */
export async function fetchUnicycle(actorId: string, keep?: string): Promise<void> {
  const left = listPlacements().filter((r) =>
    isUnicycle(r.prefabId) && r.placementId !== keep && buildOwnerId(r) === actorId);
  for (const r of left) await removeLocalPlacement(r.placementId);
}
