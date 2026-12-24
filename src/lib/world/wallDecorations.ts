/**
 * wallDecorations — thin helper to pin/unpin a Post, or hang a Lab picture,
 * on a placed wall.
 *
 * The decoration lives on the PlacementRecord (`decoration.postId`) so it
 * persists + gossips through the existing worldPlacementsStore pipeline.
 * Posts themselves remain canonical in the `posts` IndexedDB store; this
 * module never duplicates post content.
 */
import {
  listPlacements,
  patchLocalPlacementMeta,
  type PlacementRecord,
} from '@/lib/world/worldPlacementsStore';
import { readPicture, type LabPicture } from '@/lib/world/labPicture';
import { isInteriorSlot, wallPanel } from '@/lib/world/structureShape';

export async function decorateWall(
  placementId: string,
  postId: string,
): Promise<PlacementRecord | null> {
  return patchLocalPlacementMeta(placementId, {
    decoration: { postId, updatedAt: Date.now() },
  });
}

export async function clearWallDecoration(
  placementId: string,
): Promise<PlacementRecord | null> {
  return patchLocalPlacementMeta(placementId, { decoration: undefined });
}

/**
 * Pin a post to one outside wall panel of a building (User House, Blank
 * Bar). `slot` is a panel id from `structureShape.exteriorPanels`.
 */
export async function decorateBuildingWall(
  placementId: string,
  slot: string,
  postId: string,
): Promise<PlacementRecord | null> {
  const rec = listPlacements().find((r) => r.placementId === placementId);
  // Posts stay on the outside; only pictures hang indoors.
  if (!rec || isInteriorSlot(slot) || !wallPanel(rec.prefabId, slot)) return null;
  return patchLocalPlacementMeta(placementId, {
    wallArt: { ...rec.wallArt, [slot]: { postId, updatedAt: Date.now() } },
  });
}

/**
 * Hang a Lab picture on a wall, in place of whatever was there: one panel
 * of a building (outside or in), or the front of a plain wall without `slot`.
 */
export async function hangPicture(
  placementId: string,
  slot: string | null,
  picture: LabPicture,
): Promise<PlacementRecord | null> {
  const rec = listPlacements().find((r) => r.placementId === placementId);
  if (!rec) return null;
  const entry = { picture, updatedAt: Date.now() };
  if (!slot) return patchLocalPlacementMeta(placementId, { decoration: entry });
  if (!wallPanel(rec.prefabId, slot)) return null;
  return patchLocalPlacementMeta(placementId, { wallArt: { ...rec.wallArt, [slot]: entry } });
}

/** The Lab picture on a wall: a building's panel, or a plain wall without `slot`. */
export function hungPicture(rec: Pick<PlacementRecord, 'decoration' | 'wallArt'>, slot?: string): LabPicture | null {
  return readPicture((slot ? rec.wallArt?.[slot] : rec.decoration)?.picture);
}

export async function clearBuildingWall(
  placementId: string,
  slot: string,
): Promise<PlacementRecord | null> {
  const rec = listPlacements().find((r) => r.placementId === placementId);
  if (!rec?.wallArt?.[slot]) return rec ?? null;
  const { [slot]: _gone, ...wallArt } = rec.wallArt;
  return patchLocalPlacementMeta(placementId, { wallArt });
}

/** The post on one panel of a building, read defensively: records come from peers. */
export function buildingWallPostId(rec: Pick<PlacementRecord, 'wallArt'>, slot: string): string | null {
  const id = rec.wallArt?.[slot]?.postId;
  return typeof id === 'string' && id ? id : null;
}

export function getDecorationPostId(rec: PlacementRecord): string | null {
  return rec.decoration?.postId ?? null;
}