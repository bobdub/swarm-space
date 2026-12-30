import { describe, expect, it } from 'vitest';
import { EARTH_RADIUS, type Vec3 } from '../../earth';
import { EMBER_PLACES, onEmberTrace, planNormal } from '../../emberIsle/emberIslePlan';
import { groundElevationAt } from '../../groundHeight';
import { pondCentre } from '../../evolution/nurseries';
import { scarecrowSite } from '../scarecrowSite';

const metres = (a: Vec3, b: Vec3) => EARTH_RADIUS * Math.hypot(...a.map((v, i) => v - b[i]));
const place = (id: string) => planNormal(EMBER_PLACES.find((p) => p.id === id)!.at);

describe("the scarecrow on Ember's Brew", () => {
  const { normal, facing } = scarecrowSite();

  it('stands by the well on dry ground, and no longer by the village pond', () => {
    expect(groundElevationAt(normal)).toBeGreaterThan(1);
    expect(metres(normal, place('well'))).toBeLessThan(10);
    expect(metres(normal, pondCentre())).toBeGreaterThan(1000);
  });

  it('watches the pumpkin patch', () => {
    const ahead = normal.map((v, i) => v + (facing[i] * 15) / EARTH_RADIUS) as Vec3;
    expect(metres(ahead, place('pumpkins'))).toBeLessThan(metres(normal, place('pumpkins')) - 5);
  });

  it('has clear ground, with room for its arms beside its signpost', () => {
    expect(onEmberTrace(normal, 0)).toBe(true);
    expect(metres(normal, place('scarecrow'))).toBeGreaterThan(2.4);
  });
});
