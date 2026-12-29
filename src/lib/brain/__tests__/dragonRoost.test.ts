import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { EARTH_RADIUS, type Vec3 } from '../earth';
import {
  confineDragonMonument, dragonMonumentTop, dragonRoostElevation,
  DRAGON_ROOST_PROFILE, DRAGON_ROOST_TOP_M,
} from '../dragonRoost';
import { buildDragonRoostGeometry } from '@/components/brain/dragonRoostGeometry';

const pole: Vec3 = [0, -1, 0];
function normal(x: number, y: number, z: number, south = true): Vec3 {
  const len = Math.hypot(x, EARTH_RADIUS + y, z);
  return [(south ? -1 : 1) * x / len, (south ? -1 : 1) * (EARTH_RADIUS + y) / len, z / len];
}

describe('Magical Eye polar roost', () => {
  it('rises continuously from beneath the ocean bed to a flat summit at the original pole', () => {
    expect(dragonRoostElevation(pole, pole)).toBe(DRAGON_ROOST_TOP_M);
    for (const { r, y } of DRAGON_ROOST_PROFILE) {
      expect(dragonRoostElevation(normal(0, y, r), pole)).toBeCloseTo(Math.hypot(EARTH_RADIUS + y, r) - EARTH_RADIUS, 6);
    }
    expect(DRAGON_ROOST_PROFILE[DRAGON_ROOST_PROFILE.length - 1].y).toBeLessThan(-30);
    expect(dragonRoostElevation(normal(0, 0, 150), pole)).toBeNull();
    expect(dragonRoostElevation([0, 1, 0], pole)).toBeNull();
    // North is still supported if the shared village ever moves there.
    expect(dragonRoostElevation(normal(0, 12, 72, false), [0, 1, 0])).toBeCloseTo(Math.hypot(EARTH_RADIUS + 12, 72) - EARTH_RADIUS, 6);
  });

  it('matches the drawn polygon and slopes, also between the polygon vertices', () => {
    const g = buildDragonRoostGeometry();
    const m = new THREE.Mesh(g.rock, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
    const ray = new THREE.Raycaster();
    for (const r of [20, 48, 60, 76, 86, 96]) {
      for (const theta of [0, 0.037, 0.19, 0.31, 0.83]) {
        const x = Math.sin(theta) * r, z = Math.cos(theta) * r;
        const direction = new THREE.Vector3(x, EARTH_RADIUS + 15, z).normalize();
        ray.set(direction.clone().multiplyScalar(EARTH_RADIUS + 150).sub(new THREE.Vector3(0, EARTH_RADIUS, 0)), direction.clone().negate());
        const hit = ray.intersectObject(m)[0];
        expect(hit, `r=${r}, theta=${theta}`).toBeDefined();
        const height = hit.point.clone().add(new THREE.Vector3(0, EARTH_RADIUS, 0)).length() - EARTH_RADIUS;
        expect(dragonRoostElevation(normal(x, 15, z), pole)).toBeCloseTo(height, 3);
      }
    }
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
});
