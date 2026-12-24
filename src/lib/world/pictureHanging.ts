/**
 * pictureHanging — the Lab picture in your hands, waiting for a wall.
 *
 * Picking a picture in the Builder arms it here; the next tap on a wall
 * you own hangs it (`wallDecorations.hangPicture`). Local to this device:
 * only the finished hanging is saved and sent.
 */
import { getCurrentUser } from '@/lib/auth';
import { getPrefab } from '@/lib/brain/prefabHouseCatalog';
import { ownsPlacement } from './buildOwnership';
import type { LabPicture } from './labPicture';
import { buildingShape } from './structureShape';
import { listPlacements, type PlacementRecord } from './worldPlacementsStore';

export interface PictureInHand { name: string; picture: LabPicture }

let inHand: PictureInHand | null = null;
const listeners = new Set<() => void>();

export function getPictureInHand(): PictureInHand | null {
  return inHand;
}

export function setPictureInHand(next: PictureInHand | null): void {
  if (next === inHand) return;
  inHand = next;
  for (const fn of listeners) fn();
}

export function subscribePictureInHand(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** Can this piece carry a picture: a plain wall, or a building with walls. */
export function hasWalls(rec: Pick<PlacementRecord, 'prefabId'>): boolean {
  return !!buildingShape(rec.prefabId) || getPrefab(rec.prefabId)?.sectionId === 'walls';
}

/** Whether the signed-in player has any wall standing in this Brain. */
export function ownsAnyWall(): boolean {
  const me = getCurrentUser()?.id;
  return listPlacements().some((r) => ownsPlacement(r, me) && hasWalls(r));
}
