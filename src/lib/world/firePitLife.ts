/**
 * firePitLife — a Fire Pit may be built on free ground, but unless its
 * builder owns that ground it is gone 3 in-game days later.
 *
 * Nothing is sent when a pit goes: how old it is and whose land it stands
 * on are the same on every device, so each one drops it by itself (see
 * `worldPlacementsStore.sweepSpentFirePits`). No tombstone is written, so a
 * device that has not heard of a land claim yet can never delete a pit for
 * the others; it sets the pit aside and takes it up once the claim arrives.
 *
 * The days run from when it was built or last moved. Wood and Refresh do
 * not add to them. Claiming the ground in time keeps the pit for good, and
 * a pit sold with its land is the buyer's (`landSales.ts`), so it stays too.
 */
import { GAME_DAY_SECONDS, getEarthPoseTime, type Vec3 } from '@/lib/brain/earth';
import type { LandWorldId } from '@/lib/brain/worldGround';
import { FIRE_PIT_ID } from '@/lib/brain/prefabHouseCatalog';
import { normalToTangent } from '@/lib/world/landGrid';
import { getPlotAtTangent, plotKind, tangentToCell } from '@/lib/world/landPlots';
import { ownerAfterSales } from '@/lib/world/landSales';
import { placementLocalDir, poseTimeFromCreatedAt, type PlacedHandle } from '@/lib/world/placementController';

/** In-game days a Fire Pit lasts off its builder's own land (about 10 h 17 min in all). */
export const FIRE_PIT_DAYS = 3;
/** A start time further ahead than this (s) comes from a wrong clock and is not believed. */
const MAX_AHEAD_S = 300;

type Pit = Pick<PlacedHandle, 'prefabId' | 'actorId' | 'hitPoint' | 'placedAtPoseTime' | 'localNormal' | 'world' | 'createdAt'>;

/** Is the ground at this direction of a world private land of `ownerId`? */
export function isOwnGround(dir: Vec3, ownerId: string, world: LandWorldId = 'earth'): boolean {
  const { tx, tz } = normalToTangent(dir, world);
  const plot = getPlotAtTangent(tx, tz);
  return !!plot && plotKind(plot) === 'private' && plot.ownerId === ownerId;
}

/** In-game days before this pit is gone, or null when it stays (or is no pit). */
export function firePitDaysLeft(rec: Pit, now = getEarthPoseTime()): number | null {
  if (rec.prefabId !== FIRE_PIT_ID) return null;
  const dir = placementLocalDir(rec);
  const { tx, tz } = normalToTangent(dir, rec.world);
  const { cx, cz } = tangentToCell(tx, tz);
  if (isOwnGround(dir, ownerAfterSales(cx, cz, rec.actorId, rec.createdAt), rec.world)) return null;
  const since = rec.placedAtPoseTime ?? poseTimeFromCreatedAt(rec.createdAt);
  const age = since > now + MAX_AHEAD_S ? Infinity : now - since;
  return Math.max(0, FIRE_PIT_DAYS - age / GAME_DAY_SECONDS);
}

/** Has this pit had its 3 days on ground its builder does not own? */
export function isFirePitSpent(rec: Pit, now?: number): boolean {
  return firePitDaysLeft(rec, now) === 0;
}
