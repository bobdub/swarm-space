import { describe, it, expect } from 'vitest';
import { resolvePortalWorldPos, portalSurfaceRadius } from '../portalPlacement';
import { EARTH_RADIUS, getEarthPose, quatRotate } from '../earth';
import { groundElevationAt } from '../groundHeight';

type Vec3 = [number, number, number];

function findLandDir(): Vec3 {
  for (let i = 0; i < 4000; i++) {
    const t = i * 2.399963;
    const y = 1 - (2 * (i + 0.5)) / 4000;
    const r = Math.sqrt(1 - y * y);
    const d: Vec3 = [Math.cos(t) * r, y, Math.sin(t) * r];
    if (groundElevationAt(d) > 3) return d;
  }
  throw new Error('no land found');
}

describe('portal placement', () => {
  it('sits on lifted land instead of the bare EARTH_RADIUS sphere', () => {
    const dir = findLandDir();
    const pose = getEarthPose();
    // Legacy portal saved at EARTH_RADIUS + 0.05 (buried under land).
    const buried: Vec3 = [dir[0] * (EARTH_RADIUS + 0.05), dir[1] * (EARTH_RADIUS + 0.05), dir[2] * (EARTH_RADIUS + 0.05)];
    const w = resolvePortalWorldPos({ localPos: buried, pos: [0, 0, 0] }, pose);
    const r = Math.hypot(w[0] - pose.center[0], w[1] - pose.center[1], w[2] - pose.center[2]);
    expect(r).toBeCloseTo(portalSurfaceRadius(dir), 4);
    // Base sits on the baked ground the player walks on.
    expect(r - (EARTH_RADIUS + groundElevationAt(dir))).toBeGreaterThan(0);
    expect(r - (EARTH_RADIUS + groundElevationAt(dir))).toBeLessThan(0.1);
    expect(r).toBeGreaterThan(EARTH_RADIUS + 3);
  });

  it('keeps the same direction on the planet', () => {
    const dir = findLandDir();
    const pose = getEarthPose();
    const w = resolvePortalWorldPos({ localPos: dir, pos: [0, 0, 0] }, pose);
    const expected = quatRotate(pose.spinQuat, dir);
    const v: Vec3 = [w[0] - pose.center[0], w[1] - pose.center[1], w[2] - pose.center[2]];
    const len = Math.hypot(...v);
    for (let k = 0; k < 3; k++) expect(v[k] / len).toBeCloseTo(expected[k], 6);
  });
});

describe('portal placement on a coastal slope', () => {
  it('follows the baked ground, not the coarse land mask', () => {
    const raw: Vec3 = [-0.6200238325, -0.3283, -0.7125935428];
    const len = Math.hypot(...raw);
    const dir: Vec3 = [raw[0] / len, raw[1] / len, raw[2] / len];
    const pose = getEarthPose();
    const w = resolvePortalWorldPos({ localPos: dir, pos: [0, 0, 0] }, pose);
    const r = Math.hypot(w[0] - pose.center[0], w[1] - pose.center[1], w[2] - pose.center[2]);
    expect(Math.abs(r - (EARTH_RADIUS + groundElevationAt(dir)))).toBeLessThan(0.1);
  });
});
