/**
 * skyBlockers — solid things that move about the world and hide the stars
 * behind them, such as The Raven. The star hunt asks before it takes a click
 * or a held gaze as one at the sky. Glass does not count, so a figure can
 * still be found through a window. The bar has its own flag (`setIndoors`).
 */
import * as THREE from 'three';
import { rayHitGround } from '@/lib/world/groundPick';
import { getEarthPose, type EarthPose, type Vec3 } from './earth';
import { LAND_WORLDS, landUnder, pointToScene, worldRadius } from './worldGround';

const blockers = new Set<THREE.Object3D>();
const raycaster = new THREE.Raycaster();

/** Returns the way to take it out again. */
export function registerSkyBlocker(object: THREE.Object3D): () => void {
  blockers.add(object);
  return () => { blockers.delete(object); };
}

const isShown = (object: THREE.Object3D | null): boolean => !object || (object.visible && isShown(object.parent));

/** Is something solid in the way from the camera towards `dir` (world, unit)? */
export function isSkyBlocked(camera: THREE.Camera, dir: THREE.Vector3): boolean {
  if (!blockers.size) return false;
  camera.getWorldPosition(raycaster.ray.origin);
  raycaster.ray.direction.copy(dir);
  // Sprites are raycast against a camera; without one they throw.
  raycaster.camera = camera;
  // The renderer has not been over this frame's moves yet, and the raycaster reads what it left.
  for (const b of blockers) b.updateWorldMatrix(true, true);
  return raycaster.intersectObjects([...blockers], true).some(({ object, face }) => {
    if (!(object instanceof THREE.Mesh) || !isShown(object)) return false;
    const material: THREE.Material | undefined = Array.isArray(object.material) ? object.material[face?.materialIndex ?? 0] : object.material;
    return !!material?.visible && !material.transparent;
  });
}

/** Hills further off than this (m) are too low over any world's edge to hide a star. */
const HILLS_M = 1500;

/** Is there ground that way from `from` (scene): the hills round you, or any world as a whole, near or far? `dir` is a unit vector. */
export function isGroundThatWay(from: Vec3, dir: Vec3, pose: EarthPose = getEarthPose()): boolean {
  const here = landUnder(from, pose).world;
  for (const world of LAND_WORLDS) {
    const c = pointToScene([0, 0, 0], world, pose);
    const to = [c[0] - from[0], c[1] - from[1], c[2] - from[2]];
    const along = to[0] * dir[0] + to[1] * dir[1] + to[2] * dir[2];
    if (along <= 0) continue;
    const miss = Math.hypot(to[0] - dir[0] * along, to[1] - dir[1] * along, to[2] - dir[2] * along);
    if (miss < worldRadius(world)) return true;
  }
  return rayHitGround(from, dir, HILLS_M, pose, here) !== null;
}
