import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { EARTH_RADIUS, type Vec3 } from '../earth';
import {
  confineDragonMonument, dragonMonumentTop, dragonRoostElevation, monumentCameraReach,
  DRAGON_ROOST_PROFILE, DRAGON_ROOST_TOP_M, roostOutlineRadius,
} from '../dragonRoost';
import { groundElevationAt, seaFloorAt } from '../groundHeight';
import { deckElevationAt, registerDeckSurface, _resetDecksForTest } from '../sea/deckSupport';
import { keelClearance, pushOff, stepMotion, type MotionState } from '../sea/vessel';
import { getTerrainGrid } from '../terrainMesh';
import { buildDragonRoostGeometry } from '@/components/brain/dragonRoostGeometry';

const pole: Vec3 = [0, -1, 0];
function normal(x: number, y: number, z: number, south = true): Vec3 {
  const len = Math.hypot(x, EARTH_RADIUS + y, z);
  return [(south ? -1 : 1) * x / len, (south ? -1 : 1) * (EARTH_RADIUS + y) / len, z / len];
}

describe('Magical Eye polar roost', () => {
  it('crowns the mountain at the original pole, its foot buried at every bearing', () => {
    expect(dragonRoostElevation(pole, pole)).toBe(DRAGON_ROOST_TOP_M);
    for (const { r, y } of DRAGON_ROOST_PROFILE) {
      expect(dragonRoostElevation(normal(0, y, r), pole)).toBeCloseTo(Math.hypot(EARTH_RADIUS + y, r) - EARTH_RADIUS, 6);
    }
    for (let i = 0; i < 72; i++) {
      const a = i * Math.PI / 36, { r, y } = DRAGON_ROOST_PROFILE[DRAGON_ROOST_PROFILE.length - 1];
      const R = r * roostOutlineRadius(a) - 0.01, n = normal(R * Math.sin(a), y, R * Math.cos(a));
      expect(dragonRoostElevation(n, pole)!, `bearing ${i * 5}`).toBeLessThan(groundElevationAt(n));
    }
    expect(dragonRoostElevation(normal(0, DRAGON_ROOST_TOP_M, 150), pole)).toBeNull();
    expect(dragonRoostElevation([0, 1, 0], pole)).toBeNull();
    // North is still supported if the shared village ever moves there.
    expect(dragonRoostElevation(normal(0, DRAGON_ROOST_TOP_M - 28, 70, false), [0, 1, 0])).toBeCloseTo(Math.hypot(EARTH_RADIUS + DRAGON_ROOST_TOP_M - 28, 70) - EARTH_RADIUS, 6);
  });

  it('is as high as the volcano, not a spike seen from space', () => {
    const g = getTerrainGrid();
    let crest = 0;
    g.volcano.forEach((v, i) => { if (v > 1) crest = Math.max(crest, g.lift[i]); });
    expect(Math.abs(DRAGON_ROOST_TOP_M - crest)).toBeLessThan(3);
  });

  it('leaves the summit flat and the slopes walkable from the shore, with no hole or wall', () => {
    for (let a = 0; a < 360; a += 15) {
      const at = (r: number) => seaFloorAt(normal(r * Math.sin(a * Math.PI / 180), 0, r * Math.cos(a * Math.PI / 180)));
      for (let r = 240; r > 1; r -= 1) expect(at(r - 1) - at(r), `bearing ${a}, ${r} m out`).toBeLessThan(1.6);
    }
  });

  it('matches the drawn polygon and slopes, also between the polygon vertices', () => {
    const g = buildDragonRoostGeometry();
    const m = new THREE.Mesh(g.rock, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
    const ray = new THREE.Raycaster(), near = DRAGON_ROOST_TOP_M - 40;
    for (const r of [20, 48, 60, 76, 86, 96]) {
      for (const theta of [0, 0.037, 0.19, 0.31, 0.83]) {
        const x = Math.sin(theta) * r, z = Math.cos(theta) * r;
        const direction = new THREE.Vector3(x, EARTH_RADIUS + near, z).normalize();
        ray.set(direction.clone().multiplyScalar(EARTH_RADIUS + near + 150).sub(new THREE.Vector3(0, EARTH_RADIUS, 0)), direction.clone().negate());
        const hit = ray.intersectObject(m)[0];
        expect(hit, `r=${r}, theta=${theta}`).toBeDefined();
        const height = hit.point.clone().add(new THREE.Vector3(0, EARTH_RADIUS, 0)).length() - EARTH_RADIUS;
        expect(dragonRoostElevation(normal(x, near, z), pole)).toBeCloseTo(height, 3);
      }
    }
    // The pole never sees the Sun: the stone carries the Eye's light itself.
    const glow = g.rock.getAttribute('glow');
    expect(glow.count).toBe(g.rock.getAttribute('position').count);
    for (let i = 0; i < glow.count * 3; i++) expect(glow.array[i]).toBeGreaterThan(0);
    expect(g.rock.getAttribute('position').count).toBeLessThan(12000);
    expect(g.light.getAttribute('position').count).toBeLessThan(12000);
    g.rock.dispose(); g.light.dispose(); g.halo.dispose(); g.throne.dispose(); m.material.dispose();
  });

  it('leaves the throne approach open and prevents walking through the walls', () => {
    const y = DRAGON_ROOST_TOP_M;
    expect(confineDragonMonument(normal(0, y, 15), pole, y, 0.35)).toBeNull();
    expect(dragonMonumentTop(normal(0, y, 15), pole)).toBeNull();
    const hit = confineDragonMonument(normal(19.5, y, -14), pole, Math.hypot(EARTH_RADIUS + y, 19.5, 14) - EARTH_RADIUS, 0.35);
    expect(hit).not.toBeNull();
    expect(dragonMonumentTop(normal(19.5, y + 23, -14), pole)).toBeCloseTo(Math.hypot(EARTH_RADIUS + y + 23, 19.5, 14) - EARTH_RADIUS, 6);
  });

  it('stops a boat at the mountain with her bow outside it, and lets her push off', () => {
    let m: MotionState = { n: normal(0, 0, 320), heading: [0, 0, -1], vel: [0, 0, -4], yawRate: 0, aground: false };
    for (let i = 0; i < 60 * 60 && !m.aground; i++) {
      m = stepMotion({ ...m, vel: [0, 0, -4] }, { wheel: 0, sail: 0, row: 1, rowTurn: 0 }, [0, 0, 0], 1 / 60);
    }
    expect(m.aground).toBe(true);
    const fromPole = Math.hypot(m.n[0], m.n[2]) * EARTH_RADIUS;
    expect(fromPole).toBeGreaterThan(260);
    expect(fromPole).toBeLessThan(300);
    expect(keelClearance(m.n, m.heading)).toBeGreaterThan(-0.2);
    const off = pushOff(m, { wheel: 0, sail: 1, row: 0, rowTurn: 0 });
    expect(off).not.toBeNull();
    expect(off!.vel[2]).toBeGreaterThan(0);
    // Beyond the foot the bed is the baked one.
    expect(seaFloorAt(normal(0, 0, 150))).toBe(groundElevationAt(normal(0, 0, 150)));
  });

  it('is ground to whoever is on it: nobody is ever held under the rock', () => {
    const climb = normal(0, DRAGON_ROOST_TOP_M - 28, 70), up = dragonRoostElevation(climb, pole)!;
    registerDeckSurface({ id: 'rock', solid: true, elevationAt: n => dragonRoostElevation(n, pole) });
    try {
      expect(deckElevationAt(climb, up - 5)).toBeCloseTo(up, 6);
    } finally { _resetDecksForTest(); }
  });

  it('keeps the camera out of the stones behind a player, and full length in the open', () => {
    const y = DRAGON_ROOST_TOP_M;
    expect(monumentCameraReach(normal(0, y, 20), normal(0, y, 24.5), pole, y)).toBe(1);
    const reach = monumentCameraReach(normal(19.5, y, -6), normal(19.5, y, -10.5), pole, y);
    expect(reach).toBeLessThan(0.5);
  });
});
