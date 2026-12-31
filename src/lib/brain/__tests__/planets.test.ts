import { afterEach, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { EARTH_RADIUS, MOON_ORBIT_RADIUS, MOON_RADIUS, SOLAR_ORBIT_PERIOD, getEarthPoseAt, getSky, setEarthPoseTime, type Vec3 } from '../earth';
import { footingAt, fromFrame } from '../footing';
import { globeGeometry } from '../globeGeometry';
import { MOON_GRAVITY } from '../moon';
import { PLANETS, PLANET_IDS, WORLD_G, gravityOf, massOf, planetFrame, planetPose, pullAt } from '../planets';
import { GRAVITY } from '../uqrcPhysics';

afterEach(() => setEarthPoseTime(null));
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const far = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

describe('the planets', () => {
  it('pull as their mass says, by the law that gives the Earth and the Moon theirs', () => {
    expect(gravityOf(massOf(EARTH_RADIUS, 5514), EARTH_RADIUS)).toBeCloseTo(GRAVITY, 6);
    // Nothing here was fitted to the Moon: its real density gives the pull it was built with.
    expect(Math.abs(gravityOf(massOf(MOON_RADIUS, 3340), MOON_RADIUS) / MOON_GRAVITY - 1)).toBeLessThan(0.02);
    for (const id of PLANET_IDS) {
      const p = PLANETS[id];
      expect(p.gravity).toBeCloseTo((WORLD_G * p.mass) / p.radius ** 2, 9);
      // Twice as far from the middle, a quarter of the weight.
      expect(pullAt(p, [0, p.radius * 2, 0])).toBeCloseTo(p.gravity / 4, 9);
      // The spin lightens you at the equator and not at the pole.
      expect(pullAt(p, [p.radius, 0, 0])).toBeLessThan(pullAt(p, [0, p.radius, 0]));
    }
  });

  it('go round the Sun as Kepler has it, and stay clear of the Earth, the Moon and each other', () => {
    for (const id of PLANET_IDS) {
      const p = PLANETS[id];
      expect((p.year / SOLAR_ORBIT_PERIOD) ** 2).toBeCloseTo(p.out ** 3, 6);
    }
    for (let i = 0; i < 400; i++) {
      const pose = getEarthPoseAt((i * SOLAR_ORBIT_PERIOD) / 37);
      const at = PLANET_IDS.map((id) => planetPose(id, pose).at);
      at.forEach((a, k) => {
        expect(Math.abs(far(a, pose.sun) / (PLANETS[PLANET_IDS[k]].out * getSky().earthAway) - 1)).toBeLessThan(0.01);
        expect(far(a, pose.center)).toBeGreaterThan(MOON_ORBIT_RADIUS + 6000);
        for (const b of at.slice(k + 1)) expect(far(a, b)).toBeGreaterThan(5000);
      });
    }
  });

  it('turn once in their own day about a north that keeps still', () => {
    for (const id of PLANET_IDS) {
      const { day, north } = PLANETS[id];
      const [a, half, whole] = [0, 0.5, 1].map((k) => planetPose(id, getEarthPoseAt(1e6 + k * day)));
      for (const p of [a, half]) {
        expect(dot(p.y, north)).toBeCloseTo(1, 9);
        for (const [u, v] of [[p.x, p.y], [p.y, p.z], [p.z, p.x]] as const) expect(dot(u, v)).toBeCloseTo(0, 9);
      }
      expect(dot(a.x, half.x)).toBeCloseTo(-1, 6);
      expect(dot(a.x, whole.x)).toBeCloseTo(1, 6);
      // The Sun rises on one side as it sets on the other.
      expect(dot(planetPose(id, getEarthPoseAt(1e6 + 1)).x, a.z)).toBeLessThan(0);
    }
  });

  it('are drawn exactly where they hold you up, and hold whoever stands there', () => {
    setEarthPoseTime(5000);
    for (const id of PLANET_IDS) {
      const { globe, radius } = PLANETS[id];
      const mesh = new THREE.Mesh(globeGeometry(globe, 1), new THREE.MeshBasicMaterial());
      for (const n of [[0.3, 0.8, -0.2], [-0.5, 0.1, 0.7], [0.9, -0.4, 0.05]].map((v) => new THREE.Vector3(...v).normalize())) {
        const at = n.toArray() as Vec3;
        const ray = new THREE.Raycaster(n.clone().multiplyScalar(radius * 1.5), n.clone().negate());
        expect(ray.intersectObject(mesh)[0].point.length()).toBeCloseTo(radius + globe.groundAt(at), 2);
        const r = radius + globe.groundAt(at) + 1;
        expect(footingAt(fromFrame(planetFrame(id), at.map((v) => v * r) as Vec3))?.id).toBe(id);
      }
    }
  });
});
