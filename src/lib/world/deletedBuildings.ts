/**
 * deletedBuildings — putting back a building deleted by mistake.
 *
 * Deleting keeps a private copy on this device for 30 days, as long as the
 * deletion itself is remembered. A house or bar deleted without a copy
 * (by an earlier version, or on another device) left only its id, which
 * says where and when it was built (`placePrefabAtHit`): enough to raise it
 * on the same blocks, if they are still the player's own.
 *
 * Trading Stands and Fire Pits are left out: a stand's goods wait for the
 * next stand (`standVaults.ts`), and a pit put back would burn anew.
 */
import { recordPoseAt } from '@/lib/brain/recordSky';
import { getCurrentUser } from '@/lib/auth';
import { STRUCTURE_SHELL_RADIUS, type Vec3 } from '@/lib/brain/earth';
import { BLANK_BAR_ID, TRADING_STAND_ID, USER_HOUSE_ID } from '@/lib/brain/prefabHouseCatalog';
import { sampleSurfaceLift } from '@/lib/brain/surfaceProfile';
import { groundToScene, landUnder } from '@/lib/brain/worldGround';
import { getAll } from '@/lib/store';
import { networkNow } from '@/lib/time/networkClock';
import { ownsPlacement } from '@/lib/world/buildOwnership';
import { canBuildAtWorldPoint } from '@/lib/world/landPermissions';
import { placementLocalDir, placementTurn, placementWorldPoint, poseTimeFromCreatedAt, standingFrame } from '@/lib/world/placementController';
import { checkStructureHere } from '@/lib/world/standingStructures';
import { gridAlignedYaw, snapStructureDir } from '@/lib/world/structureFrame';
import { isLandBoundPiece, type StructureVerdict } from '@/lib/world/structureRules';
import { buildingShape, exteriorPanels, isStructure, wallArtKey } from '@/lib/world/structureShape';
import {
  getActiveUniverse, listAllPlacementRecords, listTombstones, removeLocalPlacement, restoreLocalPlacement,
  type PlacementRecord, type PlacementTombstone,
} from '@/lib/world/worldPlacementsStore';
import type { Post } from '@/types';

const STORAGE_KEY = 'brain-deleted-buildings-v1';
export const KEEP_DELETED_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_KEPT = 40;
/** The metres one step of an id's position stands for (`gridKey`). */
const ID_STEP_M = 0.25;
/** How far (m) a spot read from an id may miss the ground it was built on. */
const GROUND_MISS_M = 0.5;

export interface DeletedBuilding {
  record: PlacementRecord;
  deletedAt: number;
  /** No copy was kept: this was worked out from the id alone. */
  rebuilt?: true;
}

type Listener = () => void;
const listeners = new Set<Listener>();

export function subscribeDeletedBuildings(fn: Listener): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

const tell = () => listeners.forEach((fn) => fn());
const scope = (r: { universeKey?: string }) => r.universeKey || 'global';

function readKept(): DeletedBuilding[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]');
    if (!Array.isArray(list)) return [];
    return list.filter((d): d is DeletedBuilding => typeof d?.record?.placementId === 'string'
      && Number.isFinite(d.deletedAt) && Date.now() - d.deletedAt < KEEP_DELETED_MS);
  } catch {
    return [];
  }
}

function writeKept(list: DeletedBuilding[]): boolean {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(list.slice(0, MAX_KEPT)));
    return true;
  } catch {
    return false;
  }
}

/** Can this be put back once deleted? */
export function canPutBack(prefabId: string): boolean {
  return prefabId !== TRADING_STAND_ID && (isStructure(prefabId) || isLandBoundPiece(prefabId));
}

/** Delete one of the player's own placements. Returns the copy kept, if there is one. */
export async function deleteBuilding(placementId: string): Promise<DeletedBuilding | null> {
  const record = listAllPlacementRecords().find((r) => r.placementId === placementId);
  if (!record || !ownsPlacement(record, getCurrentUser()?.id)) return null;
  const entry: DeletedBuilding | null = canPutBack(record.prefabId) ? { record, deletedAt: Date.now() } : null;
  if (entry) writeKept([entry, ...readKept().filter((d) => d.record.placementId !== placementId)]);
  await removeLocalPlacement(placementId);
  tell();
  return entry;
}

function verdictFor(rec: PlacementRecord, actorId: string): StructureVerdict {
  const land = canBuildAtWorldPoint(placementWorldPoint(rec), actorId);
  if (!land.ok) return { ok: false, reason: land.reason ?? 'You cannot build here.' };
  return checkStructureHere({
    prefabId: rec.prefabId, dir: placementLocalDir(rec), yaw: placementTurn(rec), actorId, world: rec.world,
  });
}

/** The building an id was given to, as far as the id tells. */
function fromId(tomb: PlacementTombstone, actorId: string): PlacementRecord | null {
  const m = /^place:([\w-]+):(-?\d+),(-?\d+),(-?\d+):([0-9a-z]+)$/.exec(tomb.placementId);
  if (!m || (m[1] !== USER_HOUSE_ID && m[1] !== BLANK_BAR_ID)) return null;
  const prefabId = m[1];
  const shape = buildingShape(prefabId);
  const builtAt = parseInt(m[5], 36);
  if (!shape || !Number.isFinite(builtAt)) return null;
  const hitPoint = [m[2], m[3], m[4]].map((v) => Number(v) * ID_STEP_M) as unknown as Vec3;
  // The id has this device's own time; the ground turned by the network's.
  for (const skew of new Set([networkNow() - Date.now(), 0])) {
    const placedAtPoseTime = poseTimeFromCreatedAt(builtAt + skew);
    const pose = recordPoseAt(placedAtPoseTime);
    const { world, n } = landUnder(hitPoint, pose);
    const ground = world === 'earth'
      ? STRUCTURE_SHELL_RADIUS + sampleSurfaceLift(n) - Math.hypot(...hitPoint.map((v, i) => v - pose.center[i]))
      : Math.hypot(...groundToScene(n, world, 0, pose).map((v, i) => v - hitPoint[i]));
    if (Math.abs(ground) > GROUND_MISS_M) continue;
    const dir = snapStructureDir(n, gridAlignedYaw(n, 0, world), shape, world);
    const yaw = gridAlignedYaw(dir, 0, world);
    const rec: PlacementRecord = {
      placementId: tomb.placementId,
      anchorId: `anchor:${tomb.placementId}`,
      prefabId,
      actorId,
      hitPoint: groundToScene(dir, world, 0, pose),
      placedAtPoseTime,
      ...standingFrame(prefabId, dir, yaw, world),
      upOffset: 0,
      createdAt: builtAt,
      _origin: 'local',
      universeKey: scope(tomb),
    };
    if (verdictFor(rec, actorId).ok) return rec;
  }
  return null;
}

/** The player's deleted buildings that can come back in this Brain, newest first. */
export function listDeletedBuildings(): DeletedBuilding[] {
  const me = getCurrentUser()?.id;
  if (!me) return [];
  const here = getActiveUniverse();
  const standing = new Set(listAllPlacementRecords().map((r) => r.placementId));
  const kept = readKept().filter((d) => !standing.has(d.record.placementId));
  const known = new Set(kept.map((d) => d.record.placementId));
  const rebuilt = listTombstones().flatMap((tomb): DeletedBuilding[] => {
    if (scope(tomb) !== here || standing.has(tomb.placementId) || known.has(tomb.placementId)) return [];
    const record = fromId(tomb, me);
    return record ? [{ record, deletedAt: tomb.deletedAt, rebuilt: true }] : [];
  });
  return [...kept.filter((d) => scope(d.record) === here && ownsPlacement(d.record, me)), ...rebuilt]
    .sort((a, b) => b.deletedAt - a.deletedAt);
}

/** The posts the player pinned to this building's walls, newest on each. */
async function pinnedPosts(rec: PlacementRecord, authorId: string): Promise<PlacementRecord['wallArt']> {
  const posts = (await getAll<Post>('posts').catch(() => [] as Post[]))
    .filter((p) => p.author === authorId && p.wallPlacementId)
    .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
  const art: NonNullable<PlacementRecord['wallArt']> = {};
  for (const { slot } of exteriorPanels(rec.prefabId)) {
    const key = wallArtKey(rec.placementId, slot);
    const post = posts.filter((p) => p.wallPlacementId === key).pop();
    if (post) art[slot] = { postId: post.id, updatedAt: Date.parse(post.createdAt) };
  }
  return Object.keys(art).length ? art : undefined;
}

/** Put a deleted building back where it stood, at no cost. */
export async function putBackBuilding(entry: DeletedBuilding): Promise<StructureVerdict> {
  const me = getCurrentUser()?.id;
  if (!me || !ownsPlacement(entry.record, me)) return { ok: false, reason: 'Only its owner can put this back.' };
  const verdict = verdictFor(entry.record, me);
  if (verdict.ok === false) return verdict;
  const wallArt = entry.rebuilt ? await pinnedPosts(entry.record, me) : entry.record.wallArt;
  const back = await restoreLocalPlacement({ ...entry.record, ...(wallArt ? { wallArt } : null) });
  if (!back) return { ok: false, reason: 'This is already standing.' };
  writeKept(readKept().filter((d) => d.record.placementId !== entry.record.placementId));
  tell();
  return { ok: true };
}
