/**
 * AssetCaster — unified in-Canvas placement surface.
 *
 * When a placement session is armed (see `assetCaster` registry), this
 * surface:
 *   1. Arms an invisible placement surface; no confirmable object exists yet.
 *   2. First click/tap drops the ghost exactly onto the visible grid.
 *   3. Requires an explicit click/tap drop before Confirm appears.
 *
 * Ghost shape comes from the session payload (box for prefabs, ring for
 * portals). Surface is invisible when no session is pending so default
 * planet interactions remain unaffected.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import * as THREE from 'three';
import { Html } from '@react-three/drei';
import {
  EARTH_RADIUS,
  STRUCTURE_SHELL_RADIUS,
  getEarthPose,
  getEarthLocalSiteFrame,
  quatRotate,
  worldDisplacementToEarthLocal,
  type Vec3,
} from '@/lib/brain/earth';
import { getBrainPhysics } from '@/lib/brain/uqrcPhysics';
import {
  dirOverWorld, dirToScene, dirToWorld, drawnGroundRadius, groundToScene, landUnder, landWorldFrame, worldRadius, type LandWorldId,
} from '@/lib/brain/worldGround';
import { earthLocalPointToWorld } from '@/lib/brain/footing';
import { rayHitGround } from '@/lib/world/groundPick';
import { sampleSurfaceLift } from '@/lib/brain/surfaceProfile';
import { CELL, Y_STEP, WORLD_GRID_ORIGIN_ANCHOR } from '@/lib/world/buildGrid';
import { normalToTangent, tangentToSurfaceLocal } from '@/lib/world/landGrid';
import { BUILDER_MODE_EVENT, type BuilderModeEventDetail } from '@/lib/brain/useBrainBuilder';
import {
  getPendingCast,
  subscribeCast,
  setCastHitSilent,
  setCastUpOffset,
  setCastYawSilent,
  updateCastHit,
  rotateCast,
  setCastCommitter,
  confirmCast,
  clearPendingCast,
  type PendingCast,
} from '@/lib/world/assetCaster';
import { ownsPendingBuild } from '@/lib/world/buildOwnership';
import { getActiveUniverse, listPlacements } from '@/lib/world/worldPlacementsStore';
import { listPendingBuilds } from '@/lib/world/pendingBuildsStore';
import { placementLocalDir } from '@/lib/world/placementController';
import { toast } from 'sonner';
import { JETTY_ID, getPrefab } from '@/lib/brain/prefabHouseCatalog';
import { BucketModel, isBucket } from '@/components/world/BucketModel';
import { buildingShape, isStructure } from '@/lib/world/structureShape';
import { gridAlignedYaw, pieceFrame, piecesOverlap, snapPieceDir, snapStructureDir, yawFacing, type StandingPiece } from '@/lib/world/structureFrame';
import { checkStructureHere } from '@/lib/world/standingStructures';
import { isLandBoundPiece, jettySiteAt, type StructureVerdict } from '@/lib/world/structureRules';
import { StructureGhost, orientSite, orientStructure } from '@/components/world/StructureGhost';
import { EarthLocalGroup, JettyMesh } from '@/components/brain/sea/JettyMesh';
import { getBuilderTopView } from '@/lib/brain/builderCameraStore';

const RAYCAST_RADIUS = EARTH_RADIUS + 1.2;
/** Off the Earth the click catcher is this much (m) wider than the world. */
const CATCHER_OVER_M = 80;
const SURFACE_CLEARANCE = 0.03;
/** How far (m) from the camera the pointer may pick a spot. */
const PICK_REACH_M = 200;
/** Distance (m) in front of the avatar to seed the ghost. Two grid
 *  cells keeps the prefab on the first visible grid line ahead of the
 *  player instead of half-way to the horizon. */
const SPAWN_FORWARD_M = CELL * 2;
/** Pointer travel (px) under which a press counts as a click, not a drag. */
const CLICK_SLOP_PX = 6;
/** Extra fraction of a cell the pointer must travel past a boundary before
 *  the ghost hops to the next cell. Kills the jitter/jetting between cells. */
const CELL_HYSTERESIS = 0.22;
/** Per-frame easing toward the snapped target (lower = slower glide). */
const GHOST_EASE = 0.18;
const GHOST_EASE_TOP = 0.1;
/** Radius (m) inside which a neighbouring placement magnetises the ghost. */
const MAGNET_RADIUS_M = CELL * 1.2;

/** How often (s) a building's ghost is checked against the placement rules. */
const STRUCTURE_CHECK_S = 0.3;

/** Intersect a ray (origin, dir) with a sphere; return the near hit or null. */
function intersectShell(
  origin: THREE.Vector3,
  dir: THREE.Vector3,
  center: THREE.Vector3,
  radius: number,
): THREE.Vector3 | null {
  const oc = new THREE.Vector3().subVectors(origin, center);
  const b = oc.dot(dir);
  const c = oc.lengthSq() - radius * radius;
  const disc = b * b - c;
  if (disc < 0) return null;
  const t = -b - Math.sqrt(disc);
  if (t <= 0) return null;
  return new THREE.Vector3().copy(dir).multiplyScalar(t).add(origin);
}

interface AssetCasterProps {
  /** Local peer id — used to find the player body for ghost seeding. */
  selfId?: string;
}

export function AssetCaster({ selfId }: AssetCasterProps = {}) {
  const { camera } = useThree();
  const sphereRef = useRef<THREE.Mesh>(null);
  const ghostRef = useRef<THREE.Group>(null);
  const draggingRef = useRef(false);
  const pressStartRef = useRef<{ x: number; y: number } | null>(null);
  /** The world the player builds on. Every direction here is in its frame. */
  const worldRef = useRef<LandWorldId>('earth');
  // Unit direction of the ghost. Stored so the ghost sticks to the
  // rotating surface instead of drifting in world space.
  const localDirRef = useRef<Vec3 | null>(null);
  /** Snapped destination the displayed ghost eases toward. */
  const targetDirRef = useRef<Vec3 | null>(null);
  /** The session the ghost was seeded for (its handler is stable across updates). */
  const seededForRef = useRef<PendingCast['onConfirm'] | null>(null);
  /** Last committed lattice cell — powers boundary hysteresis. */
  const lastCellRef = useRef<{ ix: number; iz: number } | null>(null);
  /** Manual stack level override (null = auto-stack). */
  const manualLevelRef = useRef<number | null>(null);
  const [stackUp, setStackUp] = useState(0);
  const [cast, setCast] = useState<PendingCast | null>(() => getPendingCast());
  const freeBuildRef = useRef<boolean>(false);

  useEffect(() => {
    const onMode = (e: Event) => {
      const d = (e as CustomEvent<BuilderModeEventDetail>).detail;
      freeBuildRef.current = !!d?.freeBuild;
    };
    window.addEventListener(BUILDER_MODE_EVENT, onMode as EventListener);
    return () => window.removeEventListener(BUILDER_MODE_EVENT, onMode as EventListener);
  }, []);

  useEffect(() => subscribeCast((next) => {
    setCast(next);
    if (!next) {
      localDirRef.current = null;
      targetDirRef.current = null;
      seededForRef.current = null;
      lastCellRef.current = null;
      manualLevelRef.current = null;
      checkedRef.current = { at: 0, key: '' };
      setVerdict(null);
      setStackUp(0);
    }
  }), []);

  /** The placement being moved, if this session edits one. It must not
   *  attract or stack its own ghost. */
  const movingId = (cast?.payload as { placementId?: string } | undefined)?.placementId;

  // Houses, bars and jetties: they square up with the land blocks, start out
  // facing the player, and say why a spot won't do before anything is placed.
  const castPrefabId = (cast?.payload as { prefabId?: string } | undefined)?.prefabId ?? '';
  const structureId = cast?.kind === 'prefab' && isStructure(castPrefabId) ? castPrefabId : null;
  // Every other built piece only has to stand on the player's own land.
  const ruledId = structureId ?? (cast?.kind === 'prefab' && isLandBoundPiece(castPrefabId) ? castPrefabId : null);
  const structureShape = structureId ? buildingShape(structureId) : null;
  /** The way the player faces while the ghost follows them. */
  const facingRef = useRef<Vec3 | null>(null);
  const [verdict, setVerdict] = useState<StructureVerdict | null>(null);
  const checkedRef = useRef<{ at: number; key: string }>({ at: 0, key: '' });

  /** A building's real yaw at `dir`: the player's turn on top of their facing. */
  const structureYaw = (dir: Vec3): number => {
    const turned = (cast?.yaw ?? 0) + (cast?.follow && facingRef.current ? yawFacing(dir, facingRef.current) : 0);
    return structureShape ? gridAlignedYaw(dir, turned, worldRef.current) : turned;
  };

  const structureVerdict = (dir: Vec3): StructureVerdict => {
    if (!ruledId || !selfId) return { ok: true };
    return checkStructureHere({
      prefabId: ruledId, dir, yaw: structureYaw(dir), actorId: selfId, ignoreId: movingId, world: worldRef.current,
    });
  };

  // Convert a scene hit on the ground into a unit dir of the world built on.
  const worldHitToLocalDir = (hit: Vec3): Vec3 => dirOverWorld(hit, worldRef.current);

  const surfaceRadiusFor = (localDir: Vec3): number =>
    STRUCTURE_SHELL_RADIUS + sampleSurfaceLift(localDir) + SURFACE_CLEARANCE;

  const localDirToWorldHit = (localDir: Vec3): Vec3 => {
    if (worldRef.current !== 'earth') return groundToScene(localDir, worldRef.current, SURFACE_CLEARANCE);
    const pose = getEarthPose();
    const radius = surfaceRadiusFor(localDir);
    const wd = quatRotate(pose.spinQuat, localDir);
    return [
      pose.center[0] + wd[0] * radius,
      pose.center[1] + wd[1] * radius,
      pose.center[2] + wd[2] * radius,
    ];
  };

  const localBodyNormal = (): Vec3 | null => {
    const pose = getEarthPose();
    const physics = getBrainPhysics();
    const body = selfId ? physics.getBody(selfId) : undefined;
    if (!body) return null;
    // Interpolated read: the ghost is a visual, so it must sit in the
    // same frame as the camera and ground, not at the last tick stamp.
    const bp = (selfId ? physics.getBodyRenderPos(selfId) : undefined) ?? body.pos;
    const disp: [number, number, number] = [
      bp[0] - pose.center[0],
      bp[1] - pose.center[1],
      bp[2] - pose.center[2],
    ];

    const local = worldDisplacementToEarthLocal(disp, pose);
    const rN = Math.hypot(local[0], local[1], local[2]) || 1;
    return [local[0] / rN, local[1] / rN, local[2] / rN];
  };

  /** Single pieces on a world, built or waiting to be, for a new one to line up with. */
  const builtPieces = (world: LandWorldId): StandingPiece[] => [
    ...listPlacements().flatMap((r) => (r.world === world && r.placementId !== movingId && r.localNormal && r.localForward
      ? [{ prefabId: r.prefabId, normal: r.localNormal, forward: r.localForward }] : [])),
    ...listPendingBuilds().flatMap((r) => (r.world === world && ownsPendingBuild(r, selfId, getActiveUniverse())
      ? [{ prefabId: r.prefabId, ...pieceFrame(r.localDir, r.yaw, world).frame }] : [])),
  ].flatMap(({ prefabId, normal, forward }) => {
    const size = isLandBoundPiece(prefabId) && getPrefab(prefabId);
    return size ? [{ normal, forward, size }] : [];
  });

  /** Snap an Earth-local unit dir to the visible player-following grid.
   *  This keeps the ghost near the avatar; the old global-tangent
   *  reconstruction could jump the asset back toward the grid origin. */
  const snapLocalDirToGrid = (localDir: Vec3): Vec3 => {
    const world = worldRef.current;
    if (structureShape) return snapStructureDir(localDir, structureYaw(localDir), structureShape, world);
    if (structureId) return localDir;
    if (freeBuildRef.current) return magnetiseFreeDir(localDir);
    if (world !== 'earth') {
      const prefab = getPrefab(castPrefabId);
      return prefab ? snapPieceDir(localDir, cast?.yaw ?? 0, prefab, world, builtPieces(world)) : localDir;
    }
    const pose = getEarthPose();
    const centerN = localBodyNormal() ?? localDir;
    const centerR = surfaceRadiusFor(centerN);
    const pointR = surfaceRadiusFor(localDir);
    const centerPos: Vec3 = [centerN[0] * centerR, centerN[1] * centerR, centerN[2] * centerR];
    const pointPos: Vec3 = [localDir[0] * pointR, localDir[1] * pointR, localDir[2] * pointR];

    // Match BuildGridOverlay's visible basis exactly: it builds the local
    // disk axes from the WORLD-space up vector and global [0,1,0] ref.
    // The earlier snap math used Earth-local [0,1,0], so after planet spin
    // the ghost could quantize to a different set of lines than the ones
    // the user was seeing under their feet.
    const upW = quatRotate(pose.spinQuat, centerN);
    const refW: Vec3 = Math.abs(upW[1]) < 0.95 ? [0, 1, 0] : [1, 0, 0];
    let rx = refW[1] * upW[2] - refW[2] * upW[1];
    let ry = refW[2] * upW[0] - refW[0] * upW[2];
    let rz = refW[0] * upW[1] - refW[1] * upW[0];
    const rn = Math.hypot(rx, ry, rz) || 1;
    rx /= rn; ry /= rn; rz /= rn;
    const fx = upW[1] * rz - upW[2] * ry;
    const fy = upW[2] * rx - upW[0] * rz;
    const fz = upW[0] * ry - upW[1] * rx;

    const centerWD = quatRotate(pose.spinQuat, centerPos);
    const pointWD = quatRotate(pose.spinQuat, pointPos);
    const dx = pointWD[0] - centerWD[0];
    const dy = pointWD[1] - centerWD[1];
    const dz = pointWD[2] - centerWD[2];
    const x = dx * rx + dy * ry + dz * rz;
    const z = dx * fx + dy * fy + dz * fz;
    let offX = 0;
    let offZ = 0;
    try {
      const ref = getEarthLocalSiteFrame(WORLD_GRID_ORIGIN_ANCHOR);
      offX = centerPos[0] * ref.right[0] + centerPos[1] * ref.right[1] + centerPos[2] * ref.right[2];
      offZ = centerPos[0] * ref.forward[0] + centerPos[1] * ref.forward[1] + centerPos[2] * ref.forward[2];
    } catch { /* fall back to local centred grid */ }
    // Boundary hysteresis: only hop cells once the pointer has crossed a
    // little past the midline, so the ghost stops flickering between two
    // neighbours when the cursor sits on a grid line.
    const rawIx = (x + offX) / CELL;
    const rawIz = (z + offZ) / CELL;
    const prev = lastCellRef.current;
    let ix = Math.round(rawIx);
    let iz = Math.round(rawIz);
    if (prev) {
      if (Math.abs(rawIx - prev.ix) < 0.5 + CELL_HYSTERESIS) ix = prev.ix;
      if (Math.abs(rawIz - prev.iz) < 0.5 + CELL_HYSTERESIS) iz = prev.iz;
    }
    lastCellRef.current = { ix, iz };
    const qx = ix * CELL - offX;
    const qz = iz * CELL - offZ;
    const targetWorld: Vec3 = [
      pose.center[0] + centerWD[0] + rx * qx + fx * qz,
      pose.center[1] + centerWD[1] + ry * qx + fy * qz,
      pose.center[2] + centerWD[2] + rz * qx + fz * qz,
    ];
    return worldHitToLocalDir(targetWorld);
  };

  /**
   * Free Build: keep continuous sub-cell movement, but pull gently toward
   * the lattice when a neighbouring placement is close, so pieces still
   * seat cleanly against foundations and owned-plot edges.
   */
  const magnetiseFreeDir = (localDir: Vec3): Vec3 => {
    const world = worldRef.current;
    const here = normalToTangent(localDir, world);
    let best: { tx: number; tz: number; d: number } | null = null;
    for (const rec of listPlacements()) {
      if (rec.placementId === movingId || (rec.world ?? 'earth') !== world) continue;
      const t = normalToTangent(placementLocalDir(rec), world);
      const d = Math.hypot(t.tx - here.tx, t.tz - here.tz);
      if (d > 0.05 && d < MAGNET_RADIUS_M && (!best || d < best.d)) best = { ...t, d };
    }
    if (!best) return localDir;
    // Snap onto the neighbour's own lattice line, weighted by proximity.
    const pull = 1 - best.d / MAGNET_RADIUS_M;
    const latX = best.tx + Math.round((here.tx - best.tx) / CELL) * CELL;
    const latZ = best.tz + Math.round((here.tz - best.tz) / CELL) * CELL;
    const p = tangentToSurfaceLocal(here.tx + (latX - here.tx) * pull, here.tz + (latZ - here.tz) * pull);
    const n = Math.hypot(p[0], p[1], p[2]) || 1;
    return [p[0] / n, p[1] / n, p[2] / n];
  };

  /** Tallest existing stack top (m) in the ghost's current cell. */
  const autoStackHeight = (localDir: Vec3): number => {
    if (structureId) return 0; // buildings stand on the ground
    const world = worldRef.current;
    const here = normalToTangent(localDir, world);
    const mine = getPrefab(castPrefabId);
    let top = 0;
    for (const rec of listPlacements()) {
      if (rec.placementId === movingId || (rec.world ?? 'earth') !== world) continue;
      const prefab = getPrefab(rec.prefabId);
      if (!prefab) continue;
      // Dropped tools, food, pits and stands are not something to build on.
      if (prefab.sectionId === 'tools' || prefab.sectionId === 'consumables') continue;
      if (world !== 'earth') {
        // Walls stand on the lines between blocks there, so go by what really lies under the piece.
        const under = mine && rec.localForward && piecesOverlap(
          { frame: pieceFrame(localDir, cast?.yaw ?? 0, world).frame, size: mine },
          { frame: { normal: placementLocalDir(rec), forward: rec.localForward }, size: prefab },
        );
        if (under) top = Math.max(top, (rec.upOffset ?? 0) + prefab.height);
        continue;
      }
      const t = normalToTangent(placementLocalDir(rec));
      if (Math.abs(t.tx - here.tx) > CELL * 0.5) continue;
      if (Math.abs(t.tz - here.tz) > CELL * 0.5) continue;
      top = Math.max(top, (rec.upOffset ?? 0) + prefab.height);
    }
    return top;
  };

  /**
   * Direction a couple of grid cells in front of the avatar, along
   * the camera's forward projected onto the local tangent plane. This is
   * the anchor for a following ghost: it stays ahead of the player as
   * they walk and turn, instead of skating around with the mouse.
   */
  const dirInFrontOfAvatar = (): Vec3 | null => {
    const pose = getEarthPose();
    const physics = getBrainPhysics();
    const body = selfId ? physics.getBody(selfId) : undefined;
    if (!body) return null;
    const bp = (selfId ? physics.getBodyRenderPos(selfId) : undefined) ?? body.pos;
    // 1. The avatar's own up, in the frame of the world they are on.
    const world = worldRef.current;
    const n = dirOverWorld(bp as Vec3, world, pose);
    // 2. Camera-forward projected onto the avatar tangent plane.
    const camFwd = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion).normalize();
    const camLocal = dirToWorld([camFwd.x, camFwd.y, camFwd.z], world, pose);
    const dot = camLocal[0] * n[0] + camLocal[1] * n[1] + camLocal[2] * n[2];
    let tfx = camLocal[0] - n[0] * dot;
    let tfy = camLocal[1] - n[1] * dot;
    let tfz = camLocal[2] - n[2] * dot;
    const tfn = Math.hypot(tfx, tfy, tfz);
    if (tfn > 1e-4) {
      tfx /= tfn; tfy /= tfn; tfz /= tfn;
    } else {
      tfx = 1; tfy = 0; tfz = 0;
    }
    facingRef.current = [tfx, tfy, tfz];
    // A building starts far enough ahead that its door is in front of you.
    const reach = structureShape ? structureShape.halfD + SPAWN_FORWARD_M : SPAWN_FORWARD_M;
    // 3. Walk that far along the tangent and re-normalise.
    const baseRadius = world === 'earth' ? surfaceRadiusFor(n) : drawnGroundRadius(n, world);
    const ax = n[0] * baseRadius + tfx * reach;
    const ay = n[1] * baseRadius + tfy * reach;
    const az = n[2] * baseRadius + tfz * reach;
    const ar = Math.hypot(ax, ay, az) || 1;
    return [ax / ar, ay / ar, az / ar];
  };

  /** The world whose ground the player is over. */
  const worldUnderPlayer = (): LandWorldId => {
    const at = selfId ? getBrainPhysics().getBody(selfId)?.pos : undefined;
    return at ? landUnder(at as Vec3).world : 'earth';
  };

  // Seed the ghost when a new session arms. Both brand-new placements and
  // edits/moves get a visible ghost immediately: new placements seed a
  // couple of grid cells in front of the avatar, and (in follow mode) keep
  // riding there until the user places them.
  useEffect(() => {
    if (!cast) return;
    // Seed once per session. Later updates (hover, rotate, stack) carry a
    // world hit from an earlier frame; re-reading it would nudge the ghost.
    if (seededForRef.current === cast.onConfirm) return;
    seededForRef.current = cast.onConfirm;
    lastCellRef.current = null;
    worldRef.current = (cast.localDir && (cast.world ?? 'earth')) || worldUnderPlayer();
    if (cast.hitPoint) {
      const seeded = cast.localDir ?? worldHitToLocalDir(cast.hitPoint);
      localDirRef.current = seeded;
      targetDirRef.current = seeded;
      return;
    }
    const pose = getEarthPose();
    const center = new THREE.Vector3(pose.center[0], pose.center[1], pose.center[2]);
    let worldHit: Vec3 | null = null;
    const ahead = dirInFrontOfAvatar();
    if (ahead) {
      const snapped = snapLocalDirToGrid(ahead);
      localDirRef.current = snapped;
      targetDirRef.current = snapped;
      worldHit = localDirToWorldHit(snapped);
    } else {
      const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion).normalize();
      const origin = new THREE.Vector3().copy(camera.position);
      let hit = intersectShell(origin, dir, center, RAYCAST_RADIUS);
      if (!hit) {
        const fromCenter = new THREE.Vector3().subVectors(origin, center).normalize();
        hit = new THREE.Vector3().copy(center).addScaledVector(fromCenter, RAYCAST_RADIUS);
      }
      const snapped = snapLocalDirToGrid(worldHitToLocalDir([hit.x, hit.y, hit.z]));
      localDirRef.current = snapped;
      targetDirRef.current = snapped;
      worldHit = localDirToWorldHit(snapped);
    }
    setCastHitSilent(worldHit, true);
    // Trigger one re-render so the ghost becomes visible.
    setCast((c) => (c ? { ...c, hitPoint: worldHit, isPositioned: true } : c));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cast, camera, selfId]);

  // Keyboard verbs for a following ghost: R rotates, Esc cancels.
  useEffect(() => {
    if (!cast) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat) return;
      if (e.code === 'KeyR') {
        e.preventDefault();
        rotateCast(Math.PI / 2);
      } else if (e.code === 'Escape') {
        e.preventDefault();
        clearPendingCast();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [cast]);


  // Keep the raycast shell + ghost glued to the live Earth pose, and
  // orient the ghost tangent to the surface so it sits flat.
  useFrame(({ clock }) => {
    const pose = getEarthPose();
    if (sphereRef.current) {
      const world = worldRef.current;
      sphereRef.current.position.set(...earthLocalPointToWorld(landWorldFrame(world, pose).origin, pose));
      // Off the Earth it goes round the ground and whoever stands on it, and
      // is felt from inside: under these hills and valleys, a sphere below the
      // ground would miss every click towards the horizon.
      sphereRef.current.scale.setScalar(world === 'earth' ? 1 : (worldRadius(world) + CATCHER_OVER_M) / RAYCAST_RADIUS);
      sphereRef.current.visible = !!cast;
    }
    if (ghostRef.current) {
      // Follow mode: the ghost rides in front of the avatar, recomputed
      // from the body's facing each frame rather than from the pointer.
      if (cast?.follow) {
        const under = worldUnderPlayer();
        if (under !== worldRef.current) {
          // Off to another world with the ghost in hand: it starts afresh there.
          worldRef.current = under;
          localDirRef.current = null;
        }
        const ahead = dirInFrontOfAvatar();
        if (ahead) targetDirRef.current = snapLocalDirToGrid(ahead);
      }
      // Ease the displayed ghost toward the snapped target so it glides
      // across cells instead of teleporting.
      const tgt = targetDirRef.current;

      if (tgt) {
        const cur = localDirRef.current ?? tgt;
        const k = getBuilderTopView() ? GHOST_EASE_TOP : GHOST_EASE;
        const nx = cur[0] + (tgt[0] - cur[0]) * k;
        const ny = cur[1] + (tgt[1] - cur[1]) * k;
        const nz = cur[2] + (tgt[2] - cur[2]) * k;
        const n = Math.hypot(nx, ny, nz) || 1;
        localDirRef.current = [nx / n, ny / n, nz / n];
      }
      const ld = localDirRef.current;
      ghostRef.current.visible = !!ld && !!cast;
      if (ld && cast) {
        // Re-apply current spin to keep ghost glued to the surface.
        const world = worldRef.current;
        const wd = dirToScene(ld, world, pose);
        // Drawn on the same terrain the finished piece will stand on.
        ghostRef.current.position.set(...groundToScene(ld, world, SURFACE_CLEARANCE + (cast.upOffset ?? 0), pose));
        // Keep the registry's hitPoint in sync with the SNAPPED target
        // (ground level, no stack offset) so Confirm commits on the exact
        // lattice cell even while the visual ghost is still gliding.
        const commitDir = targetDirRef.current ?? ld;
        setCastHitSilent(localDirToWorldHit(commitDir), !!cast.isPositioned);

        const up = new THREE.Vector3(wd[0], wd[1], wd[2]).normalize();
        // Build a basis where +Y is the surface normal.
        const m = new THREE.Matrix4();
        const ref = Math.abs(up.y) < 0.95 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
        const right = new THREE.Vector3().crossVectors(ref, up).normalize();
        const fwd = new THREE.Vector3().crossVectors(up, right).normalize();
        m.makeBasis(right, up, fwd);
        const base = new THREE.Quaternion().setFromRotationMatrix(m);
        const yawQ = new THREE.Quaternion().setFromAxisAngle(up, cast.yaw ?? 0);
        ghostRef.current.quaternion.copy(yawQ).multiply(base);
        if (structureId) {
          const yaw = structureYaw(commitDir);
          orientStructure(ghostRef.current, ld, yaw, world);
        } else if (world !== 'earth') {
          orientSite(ghostRef.current, pieceFrame(ld, cast.yaw ?? 0, world).frame);
        }
        if (ruledId) {
          const yaw = structureYaw(commitDir);
          const key = `${commitDir.map((v) => v.toFixed(7)).join()}|${yaw.toFixed(3)}`;
          const since = clock.elapsedTime - checkedRef.current.at;
          if (key !== checkedRef.current.key && (since < 0 || since >= STRUCTURE_CHECK_S)) {
            checkedRef.current = { at: clock.elapsedTime, key };
            setVerdict(structureVerdict(commitDir));
          }
        }
      }
    }
  });

  const ghostMesh = useMemo(() => {
    if (!cast) return null;
    if (structureId) return <StructureGhost prefabId={structureId} ok={verdict?.ok !== false} />;
    if (isBucket(castPrefabId)) return <BucketModel opacity={0.6} glow={0.35} />;
    if (cast.ghost.kind === 'box') {
      const { w, h, d, color } = cast.ghost;
      const tint = verdict?.ok === false ? '#ef4444' : color;
      return (
        <mesh position={[0, h / 2, 0]} castShadow>
          <boxGeometry args={[w, h, d]} />
          <meshStandardMaterial
            color={tint}
            transparent
            opacity={0.55}
            emissive={tint}
            emissiveIntensity={0.35}
          />
        </mesh>
      );
    }
    // ring
    return (
      <mesh rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[0.4, 0.6, 32]} />
        <meshBasicMaterial
          color={cast.ghost.color}
          transparent
          opacity={0.65}
          side={THREE.DoubleSide}
          depthWrite={false}
        />
      </mesh>
    );
  }, [cast, castPrefabId, structureId, verdict]);

  // The Place button above the scene commits through the same check.
  const commitRef = useRef<() => void>(confirmCast);
  const casting = !!cast;
  useEffect(() => (casting ? setCastCommitter(() => commitRef.current()) : undefined), [casting]);

  if (!cast) return null;

  // The invisible shell isn't the ground, so its own hit point lands well
  // off the cursor. March to the ground the player sees.
  const groundHit = (e: ThreeEvent<PointerEvent>): Vec3 | null => {
    const { origin, direction } = e.ray;
    return rayHitGround(
      [origin.x, origin.y, origin.z],
      [direction.x, direction.y, direction.z],
      PICK_REACH_M,
      getEarthPose(),
      worldRef.current,
    );
  };
  const writeHit = (e: ThreeEvent<PointerEvent>, isPositioned: boolean) => {
    // A ray that meets no ground (sky, horizon) leaves the ghost where it is.
    const hit = groundHit(e);
    if (!hit) return;
    const snapped = snapLocalDirToGrid(worldHitToLocalDir(hit));
    targetDirRef.current = snapped;
    if (!localDirRef.current) localDirRef.current = snapped;
    // Auto-lift onto whatever already occupies this cell, unless the user
    // has taken manual control of the stack level.
    const auto = autoStackHeight(snapped);
    const up = manualLevelRef.current ?? auto;
    setStackUp(up);
    setCastUpOffset(up);
    updateCastHit(localDirToWorldHit(snapped), isPositioned);
  };
  /** Commit on the ghost's spot as it stands in the current Earth pose. */
  const commitCast = () => {
    if (cast.kind === 'portal' && worldRef.current !== 'earth') {
      toast.error('Portals can only be dropped on the Earth.', { id: 'structure-placement' });
      return;
    }
    const dir = targetDirRef.current ?? localDirRef.current;
    if (dir) setCastHitSilent(localDirToWorldHit(dir), !!cast.isPositioned);
    if (dir && ruledId) {
      // Refused here, the ghost stays in hand to try another spot.
      const v = structureVerdict(dir);
      setVerdict(v);
      if (v.ok === false) {
        toast.error(v.reason, { id: 'structure-placement' });
        return;
      }
    }
    if (dir && structureId) {
      setCastYawSilent(structureYaw(dir));
      setCastUpOffset(0);
    }
    confirmCast();
  };
  commitRef.current = commitCast;
  const handlePointerDown = (e: ThreeEvent<PointerEvent>) => {
    // Off the Earth the catcher fills the sky too, and that is no place to put anything.
    if (worldRef.current !== 'earth' && !groundHit(e)) return;
    e.stopPropagation();
    draggingRef.current = true;
    pressStartRef.current = { x: e.nativeEvent.clientX, y: e.nativeEvent.clientY };
    // A following ghost ignores where the pointer landed — it belongs in
    // front of the avatar until the user places it.
    if (!cast.follow) writeHit(e, true);
    try { (e.target as Element | null)?.setPointerCapture?.(e.pointerId); } catch { /* noop */ }
  };
  const handlePointerMove = (e: ThreeEvent<PointerEvent>) => {
    if (cast.follow) return;
    // Mouse: the ghost tracks hover continuously, no click needed.
    // Touch: the ghost tracks the finger while it is down.
    if (e.pointerType !== 'mouse' && !draggingRef.current) return;
    e.stopPropagation();
    writeHit(e, true);
  };
  const handlePointerUp = (e: ThreeEvent<PointerEvent>) => {
    const start = pressStartRef.current;
    draggingRef.current = false;
    pressStartRef.current = null;
    try { (e.target as Element | null)?.releasePointerCapture?.(e.pointerId); } catch { /* noop */ }
    if (!start) return;
    const dx = e.nativeEvent.clientX - start.x;
    const dy = e.nativeEvent.clientY - start.y;
    // A click (not a drag) commits the placement right where the ghost is.
    if (Math.hypot(dx, dy) <= CLICK_SLOP_PX) {
      e.stopPropagation();
      if (!cast.follow) writeHit(e, true);
      commitCast();
    }
  };


  // Buildings turn a quarter at a time; everything else 15°.
  const turnStep = structureShape ? Math.PI / 2 : Math.PI / 12;
  // Where a jetty would really run from here, drawn on the water.
  const jettyDir = structureId === JETTY_ID && verdict?.ok ? targetDirRef.current : null;
  const jettyFound = jettyDir ? jettySiteAt(jettyDir, structureYaw(jettyDir)) : null;
  const jettyPreview = jettyFound?.ok ? jettyFound.site : null;

  return (
    <>
      <mesh
        ref={sphereRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
      >
        <sphereGeometry args={[RAYCAST_RADIUS, 48, 32]} />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} side={THREE.DoubleSide} />
      </mesh>
      <group ref={ghostRef} visible={!!cast.hitPoint}>
        {ghostMesh}
        {cast.isPositioned && <Html
          position={structureId
            ? [0, 1.8, -(structureShape?.halfD ?? 0) - 1]
            : [0, cast.ghost.kind === 'box' ? cast.ghost.h + 0.6 : 1.2, 0]}
          center
          distanceFactor={8}
          zIndexRange={[100, 0]}
          style={{ pointerEvents: 'auto', userSelect: 'none' }}
        >
          <div
            onPointerDown={(e) => e.stopPropagation()}
            style={{
              display: 'flex',
              gap: 6,
              padding: '8px 10px',
              borderRadius: 999,
              background: 'hsla(265,70%,8%,0.92)',
              border: '2px solid hsla(265,80%,65%,0.7)',
              boxShadow: '0 0 16px hsla(265,80%,65%,0.45)',
              fontFamily: 'system-ui, sans-serif',
              fontSize: 14,
              color: 'white',
              whiteSpace: 'nowrap',
            }}
          >
            <button type="button" onClick={() => rotateCast(-turnStep)} style={btnStyle}>⟲</button>
            <button type="button" onClick={() => rotateCast(turnStep)} style={btnStyle}>⟳</button>
            {!structureId && <button
              type="button"
              title="Stack up"
              onClick={() => {
                const next = (manualLevelRef.current ?? stackUp) + Y_STEP;
                manualLevelRef.current = next;
                setStackUp(next);
                setCastUpOffset(next);
              }}
              style={btnStyle}
            >▲</button>}
            {!structureId && <button
              type="button"
              title="Stack down"
              onClick={() => {
                const next = Math.max(0, (manualLevelRef.current ?? stackUp) - Y_STEP);
                manualLevelRef.current = next === 0 ? null : next;
                setStackUp(next);
                setCastUpOffset(next);
              }}
              style={btnStyle}
            >▼</button>}

            <button type="button" onClick={() => clearPendingCast()} style={{ ...btnStyle, color: '#fda4af' }}>✕</button>
            <button type="button" onClick={commitCast} style={{ ...btnStyle, background: 'hsl(265,80%,55%)', color: 'white' }}>✓</button>
          </div>
          {verdict?.ok === false && (
            <div role="status" style={{ marginTop: 6, maxWidth: 300, padding: '6px 10px', borderRadius: 10,
              background: 'hsla(0,60%,14%,0.92)', color: '#fecaca', fontSize: 13, lineHeight: 1.35 }}>
              {verdict.reason}
            </div>
          )}
        </Html>}
      </group>
      {jettyPreview && (
        <EarthLocalGroup><JettyMesh site={jettyPreview} ghost /></EarthLocalGroup>
      )}
    </>
  );
}

const btnStyle: React.CSSProperties = {
  appearance: 'none',
  border: 'none',
  background: 'hsla(0,0%,100%,0.08)',
  color: 'white',
  borderRadius: 999,
  padding: '8px 12px',
  fontWeight: 700,
  cursor: 'pointer',
  minWidth: 40,
  minHeight: 40,
};