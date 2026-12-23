import * as THREE from 'three';

/**
 * What the sea material and the mirror pass share: the picture's uniforms,
 * the sea mesh, and whether the mirror is running. The rules are in
 * `lib/brain/sea/waterMirror.ts`; `WaterMirrorPass.tsx` draws the picture.
 */

/** Things only the mirror sees (the viewer's own body in first person). */
export const MIRROR_ONLY_LAYER = 7;

const emptyTexture = new THREE.DataTexture(new Uint8Array(4), 1, 1);
emptyTexture.needsUpdate = true;

export const waterMirrorUniforms = {
  uWmColor: { value: emptyTexture as THREE.Texture },
  uWmDepth: { value: emptyTexture as THREE.Texture },
  uWmMatrix: { value: new THREE.Matrix4() },
  uWmInverse: { value: new THREE.Matrix4() },
  uWmEye: { value: new THREE.Vector3() },
  uWmLevel: { value: 0 },
  uWmHorizon: { value: 1 },
  uWmExposure: { value: 1 },
  uWmOn: { value: 0 },
};

/**
 * The pond's share of the picture. There is one picture, of one level of
 * water at a time, so only one of this and `uWmOn` is ever above 0.
 */
export const pondMirrorOn = { value: 0 };

export function detachMirrorPicture(): void {
  pondMirrorOn.value = 0;
  waterMirrorUniforms.uWmOn.value = 0;
  waterMirrorUniforms.uWmColor.value = emptyTexture;
  waterMirrorUniforms.uWmDepth.value = emptyTexture;
}

/** The drawn sea: its frame carries the picture, and it never mirrors itself. */
let seaMesh: THREE.Object3D | null = null;
export function setSeaMesh(mesh: THREE.Object3D | null): void { seaMesh = mesh; }
export function getSeaMesh(): THREE.Object3D | null { return seaMesh; }
let pondMesh: THREE.Object3D | null = null;
export function setPondMesh(mesh: THREE.Object3D | null): void { pondMesh = mesh; }
export function getPondMesh(): THREE.Object3D | null { return pondMesh; }

/**
 * The ground's materials. The mirror eye stands below the land, and the
 * ground is drawn from both sides, so its underside would hide everything
 * on it. A reflected ray only ever meets the ground from above, so the pass
 * draws these one-sided.
 */
export const groundMaterials = new Set<THREE.Material>();

// ── Who needs to know that the mirror is running ────────────────────

let running = false;
const listeners = new Set<() => void>();
export function isMirrorRunning(): boolean { return running; }
export function setMirrorRunning(next: boolean): void {
  if (next === running) return;
  running = next;
  listeners.forEach((fn) => fn());
}
export function subscribeMirrorRunning(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}
