import { describe, expect, it } from 'vitest';
import { getCraterCarve, craterArcAt } from '../craterCarve';
import { craterStool, craterStoolNear, isByCraterStool } from '../craterStool';
import { EARTH_RADIUS } from '../earth';
import { groundElevationAt } from '../groundHeight';
import { tangentToNormal } from '@/lib/world/landFences';
import { drawnGroundRadius, normalToTangent } from '@/lib/world/landGrid';

describe('the stool by the vent', () => {
  const s = craterStool();

  it("stands on Bob the Cat's land, on the bowl's floor and clear of the vent", () => {
    const { tx, tz } = normalToTangent(s.normal);
    expect([Math.floor(tx / 2.5), Math.floor(tz / 2.5)]).toEqual([-51, 217]);
    const { neckR, rimR } = getCraterCarve();
    expect(craterArcAt(s.normal)).toBeGreaterThan(neckR + 5);
    expect(craterArcAt(s.normal)).toBeLessThan(rimR);
    expect(Math.abs(drawnGroundRadius(s.normal, 'earth') - EARTH_RADIUS - s.floor)).toBeLessThan(0.1);
  });

  it('offers itself within reach, to feet on the ground there', () => {
    const near = tangentToNormal(-125.4, 544.1), far = tangentToNormal(-122.5, 544.1);
    expect(craterStoolNear(near, groundElevationAt(near))).toBe(s);
    expect(craterStoolNear(near, s.floor + 3)).toBeNull();
    expect(craterStoolNear(far, groundElevationAt(far))).toBeNull();
    expect(isByCraterStool(far)).toBe(true);
    expect(isByCraterStool(tangentToNormal(0, 0))).toBe(false);
  });
});
