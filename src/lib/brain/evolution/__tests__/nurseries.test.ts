import { beforeAll, describe, expect, it } from 'vitest';
import {
  EARTH_EPOCH_MS, GAME_DAY_SECONDS, SHARED_VILLAGE_ISLAND_ANCHOR, getEarthLocalSiteFrame, type Vec3,
} from '../../earth';
import { groundElevationAt } from '../../groundHeight';
import { getVillageDockSite, travel } from '../../sea/dockSite';
import { sampleSurfaceClass } from '../../surfaceClass';
import { SHARED_VOLCANO_ANCHOR_ID, getVolcanoOrgan } from '../../volcanoOrgan';
import {
  EPOCH_SECONDS, GAME_DAY_S, LANDING_EPOCH, LIFE_GENESIS_S, MAX_NURSERIES, NURSERY_MIN_DEPTH_M, NURSERY_RADIUS_M, NURSERY_SPACING_M,
} from '../constants';
import { lifeAt } from '../lifecycle';
import {
  ISLAND_CLEAR_M, POND_CLEAR_M, _resetNurseriesForTest, arcM, getNurseries, isExcludedWater, isNurseryWater,
  pondCentre, type Nursery,
} from '../nurseries';

let nurseries: Nursery[] = [];
beforeAll(() => { _resetNurseriesForTest(); nurseries = getNurseries(); });

function around(n: Nursery, x: number, z: number): Vec3 {
  const d = Math.hypot(x, z);
  if (d < 1e-9) return n.home;
  const t: Vec3 = [(n.e1[0] * x + n.e2[0] * z) / d, (n.e1[1] * x + n.e2[1] * z) / d, (n.e1[2] * x + n.e2[2] * z) / d];
  return travel(n.home, t, d);
}

describe('ocean nurseries', () => {
  it('seeds a small, bounded set, one of them a short sail from the jetty', () => {
    expect(nurseries.length).toBeGreaterThanOrEqual(2);
    expect(nurseries.length).toBeLessThanOrEqual(MAX_NURSERIES);
    const near = nurseries.filter((n) => n.nearVillage);
    expect(near).toHaveLength(1);
    const dock = getVillageDockSite()!;
    expect(arcM(near[0].home, dock.boatCenter)).toBeLessThanOrEqual(650);
    for (let i = 0; i < nurseries.length; i++) {
      for (let j = i + 1; j < nurseries.length; j++) {
        expect(arcM(nurseries[i].home, nurseries[j].home)).toBeGreaterThanOrEqual(NURSERY_SPACING_M);
      }
    }
  });

  it('lies in open ocean, deep enough everywhere a cell can go in its whole life', () => {
    const volcano = getVolcanoOrgan(SHARED_VOLCANO_ANCHOR_ID);
    for (const n of nurseries) {
      expect(isNurseryWater(n.home)).toBe(true);
      expect(sampleSurfaceClass(n.home, volcano)).toBe('ocean');
      // Cells are confined to the disc: check all of it, a little beyond.
      for (let a = -4; a <= 4; a++) {
        for (let b = -4; b <= 4; b++) {
          const x = (a / 4) * NURSERY_RADIUS_M * 1.1;
          const z = (b / 4) * NURSERY_RADIUS_M * 1.1;
          expect(-groundElevationAt(around(n, x, z))).toBeGreaterThanOrEqual(NURSERY_MIN_DEPTH_M - 0.5);
        }
      }
      // And the colony really stays inside the disc.
      const col = lifeAt(n.env, 3, 120).colony;
      for (let i = 0; i < col.count; i++) expect(Math.hypot(col.cells.x[i], col.cells.z[i])).toBeLessThanOrEqual(NURSERY_RADIUS_M);
    }
  });

  it('never seeds or admits the village pond or any water on the village island', () => {
    const pond = pondCentre();
    const village = getEarthLocalSiteFrame(SHARED_VILLAGE_ISLAND_ANCHOR).normal;
    expect(isExcludedWater(pond)).toBe(true);
    expect(isNurseryWater(pond)).toBe(false);
    expect(isNurseryWater(village)).toBe(false);
    const f = getEarthLocalSiteFrame(SHARED_VILLAGE_ISLAND_ANCHOR);
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * Math.PI * 2;
      const dir: Vec3 = [
        f.right[0] * Math.cos(a) + f.forward[0] * Math.sin(a),
        f.right[1] * Math.cos(a) + f.forward[1] * Math.sin(a),
        f.right[2] * Math.cos(a) + f.forward[2] * Math.sin(a),
      ];
      for (const r of [2, 6, 12, 60, 150]) {
        expect(isNurseryWater(travel(pond, dir, Math.min(r, POND_CLEAR_M - 1)))).toBe(false);
        expect(isNurseryWater(travel(village, dir, r))).toBe(false);
      }
    }
    for (const n of nurseries) {
      expect(arcM(n.home, pond)).toBeGreaterThan(POND_CLEAR_M);
      expect(arcM(n.home, village)).toBeGreaterThanOrEqual(ISLAND_CLEAR_M);
    }
    // Land, beach and ice are never nursery water either.
    expect(isNurseryWater([0, 1, 0])).toBe(false);
  });

  it('is the same on every fresh evaluation, with an exact environment', () => {
    const first = nurseries.map((n) => ({ id: n.id, home: n.home, env: n.env }));
    _resetNurseriesForTest();
    expect(getNurseries().map((n) => ({ id: n.id, home: n.home, env: n.env }))).toEqual(first);
    for (const n of nurseries) {
      for (const v of [n.env.temperature, n.env.latLight, ...n.env.chem]) {
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1);
        expect(Number.isInteger(v * 16)).toBe(true);
      }
      expect(Number.isInteger(n.env.solarPhase * 1024)).toBe(true);
      expect(Number.isInteger(n.env.depthM * 2)).toBe(true);
      // Base cells can live in every nursery.
      expect(lifeAt(n.env, 0, 30).colony.count).toBeGreaterThan(0);
    }
    expect(new Set(nurseries.map((n) => n.env.seed)).size).toBe(nurseries.length);
  });

  it('keeps the life clock on the shared Earth clock', () => {
    expect(GAME_DAY_S).toBe(GAME_DAY_SECONDS);
    // Life began so that the first landing falls on 23 December 2026.
    expect(LIFE_GENESIS_S + LANDING_EPOCH * EPOCH_SECONDS).toBe((Date.UTC(2026, 11, 23) - EARTH_EPOCH_MS) / 1000);
  });
});
