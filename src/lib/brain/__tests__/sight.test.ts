import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { LEAST_PX, Sight } from '../sight';

const R = 1700;
const globe = { center: new THREE.Vector3(5000, 20, -300), radius: R };

/** A ball of `radius` whose middle is `up` metres over the ground, `along` metres round the globe. */
function ball(along: number, up: number, radius: number): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(radius), new THREE.MeshBasicMaterial());
  const a = along / R;
  mesh.position.set(Math.sin(a), Math.cos(a), 0).multiplyScalar(R + up).add(globe.center);
  mesh.updateMatrixWorld();
  return mesh;
}

/** A camera `up` metres over the top of the globe, looking along the ground. */
function eye(up: number): THREE.PerspectiveCamera {
  const camera = new THREE.PerspectiveCamera(60, 1.5, 0.1, 1e5);
  camera.position.set(0, R + up, 0).add(globe.center);
  camera.lookAt(camera.position.clone().add(new THREE.Vector3(1, 0, 0)));
  camera.updateMatrixWorld();
  return camera;
}

function from(up: number, on: typeof globe | null = globe): Sight {
  const sight = new Sight();
  sight.aim(eye(up), 1000, on);
  return sight;
}

/** Whether any ray from the eye to a point of the ball misses the globe: the truth, the slow way. */
function seen(camera: THREE.Camera, mesh: THREE.Mesh): boolean {
  const points = mesh.geometry.getAttribute('position');
  const sphere = new THREE.Sphere(globe.center, globe.radius);
  const to = new THREE.Vector3(), at = new THREE.Vector3(), ray = new THREE.Ray(camera.position.clone());
  for (let i = 0; i < points.count; i++) {
    to.fromBufferAttribute(points, i).applyMatrix4(mesh.matrixWorld);
    ray.direction.subVectors(to, ray.origin).normalize();
    const hit = ray.intersectSphere(sphere, at);
    if (!hit || hit.distanceTo(ray.origin) >= to.distanceTo(ray.origin)) return true;
  }
  return false;
}

describe('sight', () => {
  it('hides a house over the horizon, and not one before it', () => {
    const sight = from(1.6);
    expect(sight.hides(ball(700, 3, 5))).toBe(true);
    expect(sight.hides(ball(60, 3, 5))).toBe(false);
  });

  it('shows the same house again from higher up', () => {
    expect(from(300).hides(ball(700, 3, 5))).toBe(false);
  });

  it('never hides what a ray can reach', () => {
    for (const up of [0.5, 1.6, 20, 400, 20000]) {
      const camera = eye(up), sight = from(up);
      for (const along of [10, 80, 150, 300, 700, 1500, 3000, 5300]) for (const radius of [3, 12, 60]) {
        const mesh = ball(along, radius * 0.4, radius);
        const big = (radius * 1000) / camera.position.distanceTo(mesh.position) > 1;
        if (big && seen(camera, mesh)) expect([up, along, radius, sight.hides(mesh)]).toEqual([up, along, radius, false]);
      }
    }
  });

  it('hides nothing by the globe from under the ground, or when there is none', () => {
    expect(from(-5).hides(ball(700, 3, 5))).toBe(false);
    expect(from(1.6, null).hides(ball(700, 3, 5))).toBe(false);
  });

  it('passes over what covers next to nothing of a pixel', () => {
    const sight = from(1.6, null);
    const tall = 1000 / 2 / Math.tan(Math.PI / 6);
    const far = (0.1 * tall) / LEAST_PX;
    expect(sight.hides(ball(0, far * 1.2, 0.1))).toBe(true);
    expect(sight.hides(ball(0, far * 0.8, 0.1))).toBe(false);
  });

  it('always draws what has no bounds to trust', () => {
    const mesh = ball(700, 3, 5);
    mesh.frustumCulled = false;
    expect(from(1.6).hides(mesh)).toBe(false);
  });

  it('goes by where all the copies are, not by one', () => {
    const copies = new THREE.InstancedMesh(new THREE.SphereGeometry(1), new THREE.MeshBasicMaterial(), 2);
    copies.setMatrixAt(0, new THREE.Matrix4().setPosition(ball(700, 1, 1).position));
    copies.setMatrixAt(1, new THREE.Matrix4().setPosition(ball(720, 1, 1).position));
    expect(from(1.6).hides(copies)).toBe(true);
    copies.setMatrixAt(1, new THREE.Matrix4().setPosition(ball(20, 1, 1).position));
    copies.computeBoundingSphere();
    expect(from(1.6).hides(copies)).toBe(false);
  });
});
