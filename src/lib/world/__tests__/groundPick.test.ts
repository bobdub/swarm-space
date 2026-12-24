/**
 * Ground picking: a tool click on land lands on the lifted grass the
 * player sees, not on the sea-level catcher sphere metres below it, so
 * the target stays within reach and the swing digs instead of hitting air.
 */
import { describe, expect, it, vi } from 'vitest';

const R = 1000;
const LIFT = 6;
// This made-up planet has no village, so no pond.
vi.mock('@/lib/brain/nature/pondCarve', () => ({ pondLevelAt: () => null, pondGroundAt: () => null, pondDepthAt: () => 0 }));
vi.mock('@/lib/brain/earth', async (original) => ({
  ...(await original<typeof import('@/lib/brain/earth')>()),
  EARTH_RADIUS: 1000,
  getEarthPose: () => ({ center: [0, 0, 0], spinQuat: [0, 0, 0, 1], invSpinQuat: [0, 0, 0, 1] }),
  quatRotate: (_q: unknown, v: number[]) => v,
}));
// Land everywhere with +x > 0; sea (floor at -20) elsewhere.
vi.mock('@/lib/brain/groundHeight', () => ({ groundElevationAt: (n: number[]) => (n[0] >= 0 ? 6 : -20) }));
vi.mock('@/lib/brain/sea/seaSurface', () => ({ seaLevelAt: () => 0 }));
vi.mock('@/lib/brain/surfaceClass', () => ({ sampleSurfaceClass: (n: number[]) => (n[0] >= 0 ? 'land' : 'ocean') }));
vi.mock('@/lib/brain/beach', () => ({ isBeachAt: () => false }));
vi.mock('@/lib/brain/volcanoOrgan', () => ({ getVolcanoOrgan: () => ({}), SHARED_VOLCANO_ANCHOR_ID: 'v' }));
vi.mock('@/lib/world/digPit', () => ({ digSpotAt: (n: number[]) => ({ cellKey: 'cell', normal: n }) }));
vi.mock('@/lib/world/carvedCellsStore', () => ({
  hydrateCarvedCells: () => {},
  digCellKeyFor: () => 'cell',
  getCarvedDepth: () => 0,
  shellAtDepth: () => ({ id: 'grass', label: 'Grass', n: 1 }),
}));

import { groundToolTargetAt, projectToGround, rayHitGround } from '@/lib/world/groundPick';

const radius = (p: number[]) => Math.hypot(p[0], p[1], p[2]);

describe('rayHitGround', () => {
  it('stops on the lifted land, not the sea-level sphere', () => {
    // Camera 3 m above the grass, looking 30° down.
    const origin: [number, number, number] = [1, R + LIFT + 3, 0];
    const a = (30 * Math.PI) / 180;
    const hit = rayHitGround(origin, [Math.cos(a), -Math.sin(a), 0], 200);
    expect(hit).not.toBeNull();
    expect(radius(hit!)).toBeCloseTo(R + LIFT, 2);
    // About 3 / tan(30°) ≈ 5.2 m ahead: inside the 6 m tool reach.
    expect(Math.hypot(hit![0] - origin[0], hit![1] - origin[1])).toBeLessThan(6.5);
  });

  it('stops on the sea surface over deep water', () => {
    const hit = rayHitGround([-5, R + 4, 0], [0, -1, 0], 100);
    expect(radius(hit!)).toBeCloseTo(R, 2);
  });

  it('returns null for a ray pointing at the sky', () => {
    expect(rayHitGround([1, R + 10, 0], [0, 1, 0], 100)).toBeNull();
  });
});

describe('groundToolTargetAt', () => {
  it('turns a land point into a diggable shell target on the grass', () => {
    const t = groundToolTargetAt(projectToGround([3, R, 0]));
    expect(t.kind).toBe('shell');
    expect(radius(t.point)).toBeCloseTo(R + LIFT, 5);
  });

  it('turns open sea into a water surface target', () => {
    expect(groundToolTargetAt(projectToGround([-3, R, 0])).kind).toBe('surface');
  });
});
