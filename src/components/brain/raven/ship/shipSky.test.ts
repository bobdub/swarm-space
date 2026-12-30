import { afterEach, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { isSkyBlocked, registerSkyBlocker } from '@/lib/brain/skyBlockers';
import { bake } from './bake';
import { flyingParts, shipParts } from './shipParts';

/** The Raven in flight, far from the middle of the world and turned any way, as she is in space. */
function raven() {
  const { parts, glass } = shipParts();
  const ship = new THREE.Group();
  ship.add(new THREE.Mesh(bake([...parts, ...flyingParts()])!, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide })));
  const pane = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.045, side: THREE.DoubleSide });
  for (const g of glass) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(g.width, g.height), pane);
    m.position.set(...g.at);
    m.rotation.y = g.turnY;
    ship.add(m);
  }
  ship.position.set(41_000, -9_000, 23_000);
  ship.rotation.set(0.7, 2.1, -0.4);
  ship.updateMatrixWorld(true);
  return { ship, glass };
}

const { ship, glass } = raven();
let off = () => {};
afterEach(() => off());

/** Is the sky hidden from an eye at `from` looking at `to` (both ship frame)? */
function hidden(from: THREE.Vector3, to: THREE.Vector3): boolean {
  const camera = new THREE.PerspectiveCamera();
  camera.position.copy(ship.localToWorld(from.clone()));
  camera.updateMatrixWorld(true);
  return isSkyBlocked(camera, ship.localToWorld(to.clone()).sub(camera.position).normalize());
}

describe('the stars from aboard The Raven', () => {
  const eyes = [[0, 1.7, -13], [0, 1.7, -6], [0, 1.7, 2], [1, 1.7, 9]].map(([x, y, z]) => new THREE.Vector3(x, y, z));

  it('are hidden by her walls, ceiling and floor: only a window lets a click out', () => {
    off = registerSkyBlocker(ship);
    const panes = ship.children.slice(1);
    const ray = new THREE.Raycaster();
    let blocked = 0;
    for (const eye of eyes) {
      for (let i = 0; i < 400; i++) {
        const y = 1 - (2 * (i + 0.5)) / 400;
        const r = Math.sqrt(1 - y * y);
        const dir = new THREE.Vector3(Math.cos(i * 2.39996) * r, y, Math.sin(i * 2.39996) * r);
        if (hidden(eye, eye.clone().add(dir))) { blocked++; continue; }
        ray.set(ship.localToWorld(eye.clone()), dir.clone().transformDirection(ship.matrixWorld));
        expect(ray.intersectObjects(panes).length, `a gap from ${eye.toArray()} towards ${dir.toArray()}`).toBeGreaterThan(0);
      }
    }
    expect(blocked).toBeGreaterThan(1000);
  });

  it('can still be found through a window', () => {
    off = registerSkyBlocker(ship);
    const clear = glass.filter((g) => {
      const at = new THREE.Vector3(...g.at);
      const inside = at.clone().add(new THREE.Vector3(at.x > 0 ? -0.8 : 0.8, 0, 0));
      return Math.abs(at.x) > 2 && !hidden(inside, at);
    });
    expect(clear.length).toBeGreaterThan(0);
  });

  it('are hidden by where she is now, not where she was last drawn', () => {
    const world = new THREE.Group();
    const wall = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 0.2), new THREE.MeshBasicMaterial());
    world.add(wall);
    wall.position.z = -3;
    off = registerSkyBlocker(wall);
    const camera = new THREE.PerspectiveCamera();
    const ahead = new THREE.Vector3(0, 0, -1);
    expect(isSkyBlocked(camera, ahead)).toBe(true);
    world.position.x = 50;
    expect(isSkyBlocked(camera, ahead)).toBe(false);
    camera.position.x = 50;
    expect(isSkyBlocked(camera, ahead)).toBe(true);
  });

  it('are hidden by nothing once she is gone', () => {
    registerSkyBlocker(ship)();
    expect(hidden(eyes[0], new THREE.Vector3(0, 9, -13))).toBe(false);
  });
});
