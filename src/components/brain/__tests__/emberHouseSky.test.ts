import { afterEach, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { emberHouseSites } from '@/lib/brain/emberIsle/emberHouses';
import { isSkyBlocked, registerSkyBlocker } from '@/lib/brain/skyBlockers';
import { buildEmberHouse } from '../emberHouseParts';

describe("the sky from the houses of Ember's Brew", () => {
  let off = () => {};
  afterEach(() => off());

  it('is hidden by roof and walls, and seen through a window', () => {
    for (const site of emberHouseSites()) {
      const house = new THREE.Group();
      for (const [g] of buildEmberHouse(site).parts) house.add(new THREE.Mesh(g, new THREE.MeshBasicMaterial()));
      off = registerSkyBlocker(house);
      const from = (x: number, y: number, z: number, dir: [number, number, number]) => {
        const camera = new THREE.PerspectiveCamera();
        camera.position.set(x, y, z);
        return isSkyBlocked(camera, new THREE.Vector3(...dir).normalize());
      };
      const top = (site.house.floors - 1) * site.house.storeyM + 1.6;
      expect(from(0.4, top, 0.6, [0.05, 1, 0.1]), `${site.house.id} roof`).toBe(true);
      expect(from(site.house.halfW + 4, 1.6, 0, [0.2, 1, 0]), `${site.house.id} outside`).toBe(false);
      const pane = site.house.openings.find((o) => o.sill > 0 && o.side === 'right')!;
      // Between the bars.
      const near = site.house.halfW - 0.8;
      expect(from(near, 1.7, pane.at + pane.half / 2, [1, 0.02, 0]), `${site.house.id} window`).toBe(false);
      off();
    }
  });
});
