/**
 * skyBlockers — solid things that move about the world and hide the stars
 * behind them, such as The Raven. The star hunt asks before it takes a click
 * or a held gaze as one at the sky. Glass does not count, so a figure can
 * still be found through a window. The bar has its own flag (`setIndoors`).
 */
import * as THREE from 'three';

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
