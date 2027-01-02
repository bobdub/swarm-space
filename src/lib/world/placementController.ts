/**
 * placementController — Phase 5 World Tools.
 *
 * Converts a world-space pointer hit on Earth into an Earth-local site
 * frame, registers a synthetic anchor id, then routes through the
 * existing `BuilderBlockEngine` so all downstream invariants (UQRC body,
 * support basin, tick re-stamping) stay intact. Emits a `world.mutation`
 * scaffold-bus event so labour credit + sub-Q telemetry flow through the
 * shared bus exactly as sculpting does.
 */
import { recordPoseAt } from '@/lib/brain/recordSky';
import {
  EARTH_EPOCH_MS,
  STRUCTURE_SHELL_RADIUS,
  getEarthPose,
  getEarthPoseTime,
  registerLocalSiteFrame,
  quatRotate,
  type Vec3,
} from '@/lib/brain/earth';
import { groundToScene, landUnder, landWorldFrame, pointToScene, type LandWorldId } from '@/lib/brain/worldGround';
import { toFrame, worldToEarthLocal } from '@/lib/brain/footing';
import { pieceFrame, pieceTurn, structureFrame } from '@/lib/world/structureFrame';
import { isStructure } from '@/lib/world/structureShape';
import { getBuilderBlockEngine } from '@/lib/brain/builderBlockEngine';
import { getPrefab } from '@/lib/brain/prefabHouseCatalog';
import { sampleSurfaceLift } from '@/lib/brain/surfaceProfile';
import { emitWorldMutation } from '@/lib/world/world.bus';

export interface PlaceAtHitInput {
  /** The scene point clicked just now; with `placedAtPoseTime`, a point as saved. */
  hitPoint: Vec3;
  prefabId: string;     // catalog id (built-in or minted)
  actorId: string;      // local peer id
  yaw?: number;
  /** Vertical stack offset (m) above the local surface. */
  upOffset?: number;
  /** Stable id; if omitted, derived from prefab + grid-snapped hit. */
  placementId?: string;
  /** Shared-epoch Earth pose time when the placement was authored. */
  placedAtPoseTime?: number;
  /** Optional persisted Earth-local frame for lossless replay on refresh. */
  localNormal?: Vec3;
  localForward?: Vec3;
  localRight?: Vec3;
  /** The world the persisted frame is on, when that is not the Earth. Without a frame it is read from `hitPoint`. */
  world?: LandWorldId;
  /** Skip the placement labour credit (putting a carried tool down is not building). */
  noLabour?: boolean;
}

function gridKey(p: Vec3, step = 0.25): string {
  return [p[0], p[1], p[2]]
    .map((v) => Math.round(v / step))
    .join(',');
}

/** The frame at a saved point. */
function deriveLocalFrame(hitPoint: Vec3, poseTime: number): {
  normal: Vec3;
  forward: Vec3;
  right: Vec3;
  world?: LandWorldId;
} {
  const { world, n: normal } = landUnder(hitPoint, recordPoseAt(poseTime));
  const ref: Vec3 = Math.abs(normal[1]) < 0.95 ? [0, 1, 0] : [1, 0, 0];
  let rx = ref[1] * normal[2] - ref[2] * normal[1];
  let ry = ref[2] * normal[0] - ref[0] * normal[2];
  let rz = ref[0] * normal[1] - ref[1] * normal[0];
  const rn = Math.hypot(rx, ry, rz) || 1;
  rx /= rn; ry /= rn; rz /= rn;
  const fx = normal[1] * rz - normal[2] * ry;
  const fy = normal[2] * rx - normal[0] * rz;
  const fz = normal[0] * ry - normal[1] * rx;
  return { normal, forward: [fx, fy, fz], right: [rx, ry, rz], ...(world === 'earth' ? null : { world }) };
}

/** A point of the scene now, as it is saved with the time `poseTime`: in the frame records are written in (`recordSky.ts`). */
export function recordPoint(hit: Vec3, poseTime: number, from = getEarthPose()): Vec3 {
  const { world } = landUnder(hit, from);
  const c = toFrame(landWorldFrame(world, from), worldToEarthLocal(hit, from));
  return pointToScene(c, world, recordPoseAt(poseTime));
}

export interface PlacedHandle {
  placementId: string;
  anchorId: string;
  prefabId: string;
  actorId: string;
  hitPoint: Vec3;
  placedAtPoseTime: number;
  localNormal?: Vec3;
  localForward?: Vec3;
  localRight?: Vec3;
  /** The world it stands on, when that is not the Earth: the `local*` directions are then in that world's own frame. */
  world?: LandWorldId;
  yaw: number;
  upOffset?: number;
  createdAt: number;
}

export function poseTimeFromCreatedAt(createdAt: number): number {
  return Math.max(0, (createdAt - EARTH_EPOCH_MS) / 1000);
}

type AnchoredPlacement = Pick<PlacedHandle, 'hitPoint' | 'placedAtPoseTime' | 'localNormal' | 'world'>;

/** The world a placement stands on. */
export const placementWorld = (rec: { world?: LandWorldId }): LandWorldId => rec.world ?? 'earth';

/** Direction a placement stands at, in its world's frame (Earth-local on the Earth). Never changes as that world turns. */
export function placementLocalDir(rec: AnchoredPlacement): Vec3 {
  return rec.localNormal ?? deriveLocalFrame(rec.hitPoint, rec.placedAtPoseTime).normal;
}

/**
 * World point on the ground where a placement stands right now. The stored
 * `hitPoint` is only true at `placedAtPoseTime`, in the sky records are
 * written in, so read this whenever a live world position is needed.
 */
export function placementWorldPoint(rec: AnchoredPlacement): Vec3 {
  const dir = placementLocalDir(rec);
  const pose = getEarthPose();
  const world = placementWorld(rec);
  if (world !== 'earth') return groundToScene(dir, world, 0, pose);
  const r = STRUCTURE_SHELL_RADIUS + sampleSurfaceLift(dir);
  const wd = quatRotate(pose.spinQuat, dir);
  return [pose.center[0] + wd[0] * r, pose.center[1] + wd[1] * r, pose.center[2] + wd[2] * r];
}

/**
 * The handle for an existing placement moved to a live world hit. The hit is
 * re-stamped with the pose time it was chosen at; keeping the original build
 * time would turn the new spot by however far Earth has spun since then.
 */
export function movedPlacementHandle<T extends PlacedHandle>(
  rec: T,
  hit: Vec3,
  yaw: number,
  upOffset: number,
): T {
  // Read the hit in the pose the pointer and ghost used, then restate it at
  // the exact pose time that is stored, so the pair always agree.
  const from = getEarthPose();
  const { world, n } = landUnder(hit, from);
  const placedAtPoseTime = getEarthPoseTime();
  const hitPoint = recordPoint(hit, placedAtPoseTime, from);
  const { world: _was, ...rest } = rec;
  if (world !== 'earth') {
    return { ...rest, ...standingFrame(rec.prefabId, n, yaw, world), hitPoint, placedAtPoseTime, upOffset } as unknown as T;
  }
  const frame = deriveLocalFrame(hitPoint, placedAtPoseTime);
  return {
    ...rest,
    hitPoint,
    placedAtPoseTime,
    localNormal: frame.normal,
    localForward: frame.forward,
    localRight: frame.right,
    yaw,
    upOffset,
  } as unknown as T;
}

/** The turn a player gave a placement, to go on from when it is moved. */
export const placementTurn = (rec: PlacedHandle): number =>
  (isStructure(rec.prefabId) ? rec.yaw : pieceTurn(rec));

/** The frame and yaw to save for a piece or building put down at `dir`, the player's turn being `yaw`. */
export function standingFrame(prefabId: string, dir: Vec3, yaw: number, world: LandWorldId) {
  const { frame, yaw: saved } = isStructure(prefabId)
    ? { frame: structureFrame(dir, 0, world), yaw } : pieceFrame(dir, yaw, world);
  return {
    localNormal: frame.normal, localForward: frame.forward, localRight: frame.right, yaw: saved,
    ...(world === 'earth' ? null : { world }),
  };
}

/**
 * Place a prefab at a world hit point. Caller is responsible for
 * persisting/gossiping the returned handle (see worldPlacementsStore).
 */
export function placePrefabAtHit(input: PlaceAtHitInput): PlacedHandle | null {
  const prefab = getPrefab(input.prefabId);
  if (!prefab) {
    console.warn('[placement] unknown prefab', input.prefabId);
    return null;
  }
  const placedAtPoseTime = input.placedAtPoseTime ?? getEarthPoseTime();
  const hitPoint = input.placedAtPoseTime === undefined ? recordPoint(input.hitPoint, placedAtPoseTime) : input.hitPoint;
  const placementId =
    input.placementId ?? `place:${input.prefabId}:${gridKey(hitPoint)}:${Date.now().toString(36)}`;
  const anchorId = `anchor:${placementId}`;
  const frame = input.localNormal && input.localForward && input.localRight
    ? {
        normal: input.localNormal,
        forward: input.localForward,
        right: input.localRight,
        world: input.world,
      }
    : deriveLocalFrame(hitPoint, placedAtPoseTime);
  registerLocalSiteFrame(anchorId, frame.normal, frame.forward, frame.right, frame.world);

  const block = getBuilderBlockEngine().placeBlock({
    id: placementId,
    kind: prefab.id,
    anchorPeerId: anchorId,
    rightOffset: 0,
    forwardOffset: 0,
    upOffset: input.upOffset ?? 0,
    yaw: input.yaw ?? 0,
    mass: prefab.mass,
    basin: prefab.basin,
    meta: {
      prefabId: prefab.id,
      placedBy: input.actorId,
      hitPoint,
      // A building is walked into: its walls are solid through its own deck
      // (`structureDeck.ts`), never as one round post in the middle.
      ...(prefab.sectionId === 'buildings' ? { solidRadius: 0 } : null),
    },
  });

  // Labour weight for placement is small but non-zero — credits the
  // placer through coin.bus' world.mutation subscription.
  if (!input.noLabour) {
    emitWorldMutation({
      actorId: input.actorId,
      targetKey: block.bodyId,
      effectiveCut: 0,
      resistance: 0,
      laborWeight: Math.max(0.01, prefab.mass * 0.01),
    });
  }

  return {
    placementId,
    anchorId,
    prefabId: input.prefabId,
    actorId: input.actorId,
    hitPoint,
    placedAtPoseTime,
    localNormal: frame.normal,
    localForward: frame.forward,
    localRight: frame.right,
    ...(frame.world && frame.world !== 'earth' ? { world: frame.world } : null),
    yaw: input.yaw ?? 0,
    upOffset: input.upOffset ?? 0,
    createdAt: Date.now(),
  };
}