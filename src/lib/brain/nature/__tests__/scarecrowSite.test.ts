import { describe, expect, it } from 'vitest';
import { EARTH_RADIUS } from '../../earth';
import { pondDepthAt, pondGroundAt } from '../pondCarve';
import { pondRackSite } from '../pondRods';
import { scarecrowSite } from '../scarecrowSite';

describe('the scarecrow by the village pond', () => {
  const { normal, toWater } = scarecrowSite();

  it('stands on dry bank inside the rim, facing the water', () => {
    expect(pondGroundAt(normal)).not.toBeNull();
    expect(pondDepthAt(normal)).toBe(0);
    const ahead = normal.map((v, i) => v + (toWater[i] * 3) / EARTH_RADIUS) as [number, number, number];
    expect(pondDepthAt(ahead)).toBeGreaterThan(0.5);
  });

  it('leaves the rack of rods clear', () => {
    const rack = pondRackSite().normal;
    expect(EARTH_RADIUS * Math.hypot(...normal.map((v, i) => v - rack[i]))).toBeGreaterThan(5);
  });
});
