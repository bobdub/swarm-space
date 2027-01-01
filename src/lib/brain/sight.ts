/**
 * sight: what a camera cannot see even though it looks that way.
 *
 * three.js leaves out what lies beside or behind the camera, but it knows nothing of the planet in between: a village
 * over the horizon was drawn in full, every frame, and then hidden by the ground. This says which things are
 *
 * - wholly behind the globe, and
 * - so small from here that they cover next to nothing of a pixel.
 *
 * Both go by the sphere round a thing, as three's own check does, so a thing is left out only once all of it is hidden:
 * nothing disappears that somebody could see. What has no such sphere to trust (`frustumCulled` off) is always drawn.
 */
import * as THREE from 'three';

/** A globe that hides what lies behind it. `radius` is of its lowest dry land. */
export interface Globe { center: THREE.Vector3; radius: number }

/** Less than this many pixels from its middle to its edge, and a thing is not worth drawing. */
export const LEAST_PX = 0.12;

type Drawn = THREE.Object3D & { geometry?: THREE.BufferGeometry; boundingSphere?: THREE.Sphere | null; computeBoundingSphere?: () => void; isSprite?: boolean };

/** Angle at the globe's middle from a point at `r` to where its view touches the ground. */
const reach = (radius: number, r: number): number => (r > radius ? Math.acos(radius / r) : 0);

export class Sight {
  private readonly sphere = new THREE.Sphere();
  private readonly frustum = new THREE.Frustum();
  private readonly matrix = new THREE.Matrix4();
  private readonly eye = new THREE.Vector3();
  private readonly out = new THREE.Vector3();
  private globe: Globe | null = null;
  private eyeR = 0;
  private eyeReach = 0;
  private pxAtOneMetre = 0;

  /** Look through this camera, at a picture so many pixels high. Its matrices and the scene's must be of this frame. */
  aim(camera: THREE.Camera, heightPx: number, globe: Globe | null): void {
    this.frustum.setFromProjectionMatrix(this.matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    this.eye.setFromMatrixPosition(camera.matrixWorld);
    this.pxAtOneMetre = (camera as THREE.PerspectiveCamera).isPerspectiveCamera ? (camera.projectionMatrix.elements[5] * heightPx) / 2 : 0;
    this.globe = globe;
    if (!globe) return;
    this.eyeR = this.out.subVectors(this.eye, globe.center).length();
    this.out.divideScalar(this.eyeR || 1);
    this.eyeReach = reach(globe.radius, this.eyeR);
  }

  /** The sphere round a thing, in the world; false when there is none to trust. */
  private round(object: Drawn): boolean {
    if (!object.frustumCulled || object.isSprite || !object.geometry) return false;
    let own = object.boundingSphere;
    if (own === undefined) {
      if (!object.geometry.boundingSphere) object.geometry.computeBoundingSphere();
      own = object.geometry.boundingSphere;
    } else if (own === null) {
      object.computeBoundingSphere?.();
      own = object.boundingSphere;
    }
    if (!own || !(own.radius >= 0)) return false;
    this.sphere.copy(own).applyMatrix4(object.matrixWorld);
    return true;
  }

  /** Whether the globe hides all of it, or it is too small from here to see. */
  hides(object: THREE.Object3D): boolean {
    if (!this.round(object)) return false;
    const { center, radius } = this.sphere;
    const away = center.distanceTo(this.eye) - radius;
    if (away > 0 && radius * this.pxAtOneMetre < LEAST_PX * away) return true;
    const globe = this.globe;
    // From inside the globe (a pit, under water) nothing is over the horizon.
    if (!globe || this.eyeR <= globe.radius) return false;
    const x = center.x - globe.center.x, y = center.y - globe.center.y, z = center.z - globe.center.z;
    const r = Math.hypot(x, y, z);
    if (radius >= r) return false;
    const apart = Math.acos(THREE.MathUtils.clamp((x * this.out.x + y * this.out.y + z * this.out.z) / r, -1, 1));
    // As high as its top, and as near as its nearest side.
    return apart - Math.asin(radius / r) > this.eyeReach + reach(globe.radius, r + radius);
  }

  /** Whether it is in the camera's frame. */
  faces(object: THREE.Object3D): boolean { return !this.round(object) || this.frustum.intersectsSphere(this.sphere); }
}
