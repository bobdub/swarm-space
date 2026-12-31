import { describe, expect, it } from 'vitest';
import { isCindraLava } from '../../cindraLava';
import { EARTH_EPOCH_MS, EARTH_RADIUS, getEarthPoseAt, type Vec3 } from '../../earth';
import { PLANET_POOLS, POOL_BED_M, POOL_DEPTH_M, POOL_RIM_M, POOL_WATER_M } from '../../planetPools';
import { PLANETS, PLANET_IDS, planetPose } from '../../planets';
import { EPOCH_SECONDS, EPOCH_TICKS, FOUNDER_CELLS, LIFE_GENESIS_S, NURSERY_RADIUS_M } from '../constants';
import { lightAt, solarHourOf } from '../environment';
import { findFirstPlant, isMushroom } from '../firstPlant';
import { findFirstWalker } from '../firstWalker';
import { NurseryLife, lifeClockAt } from '../lifecycle';
import { genesisCheckpoint, stepCheckpoint } from '../lineage';
import { DERIVED, derive } from '../model';
import { arcM, bearing, type Nursery } from '../nurseries';
import { PLANET_LIFE, getLandLife, getPlanetLife, getPoolLife, lifeOn } from '../planetSites';

const each = Array.from({ length: 48 }, (_, k) => k);
/** The first moment of each one's life, and the days its first rooted body and first walker come ashore. */
const DATES = {
  cindra: [Date.UTC(2027, 0, 1, 11), '2027-01-19', '2027-02-04'],
  verdane: [Date.UTC(2026, 11, 31, 11), '2027-01-12', '2027-02-17'],
  nivara: [Date.UTC(2027, 0, 2, 11), '2027-01-12', '2027-01-21'],
} as const;

describe.each(PLANET_IDS)('%s', (id) => {
  const { radius: R, globe: { groundAt: ground } } = PLANETS[id];
  const { life: LIFE, firstRooted, firstWalker } = PLANET_LIFE[id];
  const pools = PLANET_POOLS[id];
  const sites = getPoolLife(id);
  /** The place `m` metres from a site, one of 48 ways round. */
  const at = (s: Nursery, m: number, k: number) => {
    const b = bearing(s.e1, s.e2, k, 48);
    const v = s.home.map((x, j) => x + (b[j] * m) / R);
    const l = Math.hypot(...v);
    return v.map((x) => x / l) as Vec3;
  };
  const apart = (a: Nursery, b: Nursery) => (arcM(a.home, b.home) * R) / EARTH_RADIUS;

  describe('its pools', () => {
    it('hold their water: a level bed under every cell, and ground all round above the surface', () => {
      pools.forEach((p, i) => {
        for (const m of [0, 3, 6, NURSERY_RADIUS_M]) for (const k of each) expect(p.level - ground(at(sites[i], m, k))).toBeCloseTo(POOL_DEPTH_M, 1);
        // Every way out crosses a shore before the water laid down ends, and there is none further on.
        for (const k of each) {
          const heights = Array.from({ length: POOL_WATER_M - POOL_BED_M + 1 }, (_, j) => ground(at(sites[i], POOL_BED_M + j, k)) - p.level);
          expect(Math.max(...heights), `${p.id} ${k}`).toBeGreaterThan(0.05);
          const shore = heights.findIndex((h) => h > 0);
          expect(heights.slice(shore).every((h) => h > 0), `${p.id} ${k}`).toBe(true);
          expect(ground(at(sites[i], POOL_WATER_M, k))).toBeGreaterThan(p.level);
        }
      });
      expect(POOL_WATER_M).toBeGreaterThan(POOL_RIM_M);
      // No lava under or beside the water.
      if (id === 'cindra') for (const s of sites) for (let m = 0; m <= POOL_WATER_M; m += 2) for (const k of each) expect(isCindraLava(at(s, m, k)), s.id).toBe(false);
    });

    it('lie far apart', () => {
      for (const a of sites) for (const b of sites) if (a !== b) expect(apart(a, b)).toBeGreaterThan(R * 0.6);
    });
  });

  describe('its first cells', () => {
    it("begin at midnight in New Zealand, all from the planet's own first cell", () => {
      expect(EARTH_EPOCH_MS + LIFE.genesisS * 1000).toBe(DATES[id][0]);
      expect(lifeClockAt(LIFE.genesisS - 1, LIFE).alive).toBe(false);
      expect(new Set(sites.map((s) => s.env.seed)).size).toBe(sites.length);
      for (const s of sites) {
        expect(genesisCheckpoint(s.env).lineages).toMatchObject([{ rootId: LIFE.baseCellId }]);
        const life = new NurseryLife(s.env);
        life.advanceTo(0, 0, { epochs: 0, ticks: 0 });
        expect(life.colony.count).toBe(FOUNDER_CELLS);
        life.advanceTo(0, EPOCH_TICKS - 1, { epochs: 0, ticks: Infinity });
        expect(life.colony.count).toBeGreaterThan(FOUNDER_CELLS / 2);
      }
    });

    it('never die out in their first 60 days, and part into new species', () => {
      for (const s of sites) {
        let cp = genesisCheckpoint(s.env);
        while (cp.epoch < 60 * 144) {
          cp = stepCheckpoint(cp, s.env);
          // Seeded again by the base cell: the pool had been empty.
          expect(cp.lineages.some((l) => l.depth === 0 && l.bornEpoch > 0), `${s.id} ${cp.epoch}`).toBe(false);
        }
        expect(cp.speciations, s.id).toBeGreaterThan(3);
      }
    });

    it('have day when the Sun is up over their own pool', () => {
      for (const s of sites) for (let e = 0; e < 40; e++) {
        const seconds = LIFE.genesisS + e * 600;
        const pose = getEarthPoseAt(seconds);
        const p = planetPose(id, pose);
        const to = [0, 1, 2].map((k) => pose.sun[k] - p.at[k]);
        const up = [0, 1, 2].map((k) => p.x[k] * s.home[0] + p.y[k] * s.home[1] + p.z[k] * s.home[2]);
        const high = (to[0] * up[0] + to[1] * up[1] + to[2] * up[2]) / Math.hypot(...to);
        const hour = solarHourOf(s.env, e, 0);
        // Well into the day or the night by its clock; the seasons move dawn and dusk.
        if (hour > 9.5 && hour < 14.5) expect(high, `${s.id} ${hour}`).toBeGreaterThan(0);
        if (hour < 2.5 || hour > 21.5) { expect(high, `${s.id} ${hour}`).toBeLessThan(0); expect(lightAt(s.env, e, 0)).toBe(0); }
      }
    });

    it('are found only from their own planet', () => {
      const n = sites[1].home;
      expect(lifeOn(id, n, 170).near.map((s) => s.id).sort()).toEqual([sites[1].id, `meadow-${sites[1].id}`, `shore-${sites[1].id}`].sort());
      expect(lifeOn(id, n, 170).life).toBe(LIFE);
      for (const w of PLANET_IDS) expect(lifeOn(w, n, 1e6).near.every((s) => s.on!.id === w)).toBe(true);
      expect(lifeOn('moon', n, 1e6).near).toEqual([]);
      expect(lifeOn('earth', n, 1e6).near.some((s) => s.env.world)).toBe(false);
    });
  });

  describe('life on its land', () => {
    it('comes from the first bodies in any pool that could live there', () => {
      expect(findFirstPlant(sites, 3000)).toEqual(firstRooted);
      expect(findFirstWalker(sites, 7200)).toEqual(firstWalker);
      const day = (epoch: number) => new Date(EARTH_EPOCH_MS + (LIFE.genesisS + epoch * EPOCH_SECONDS) * 1000).toISOString().slice(0, 10);
      expect([day(firstRooted.epoch), day(firstWalker.epoch)]).toEqual(DATES[id].slice(1));
      // Most live on what others leave, but Nivara's land begins with a plant.
      const d = new Float64Array(DERIVED);
      derive(Float64Array.from(firstRooted.genome), 0, getLandLife(id).find((s) => s.env.rooted && s.id.endsWith(firstRooted.nurseryId))!.env, d, 0);
      expect(isMushroom(d)).toBe(id !== 'nivara');
    });

    it('stands on dry, level ground by its pool, no two places in one', () => {
      const land = getLandLife(id);
      expect(land).toHaveLength(10);
      for (const s of land) {
        const heights = [0, 5, NURSERY_RADIUS_M].flatMap((m) => each.map((k) => ground(at(s, m, k))));
        // Clear of the water, which ends inside the rim.
        for (const p of sites) expect(apart(s, p), s.id).toBeGreaterThan(POOL_RIM_M + NURSERY_RADIUS_M);
        expect(Math.max(...heights) - Math.min(...heights), s.id).toBeLessThan(1);
        if (id === 'cindra') for (const m of [0, 3, 6, NURSERY_RADIUS_M]) for (const k of each) expect(isCindraLava(at(s, m, k)), s.id).toBe(false);
      }
      const all = getPlanetLife(id);
      for (const a of all) for (const b of all) {
        if (a !== b) expect(apart(a, b), `${a.id} ${b.id}`).toBeGreaterThan(2 * NURSERY_RADIUS_M);
      }
    });

    it('is settled first by its own pool and last furthest away, and never lies empty for long', () => {
      for (const s of getLandLife(id)) {
        const first = s.env.rooted ? firstRooted : firstWalker;
        const { epoch } = s.env.founder!;
        if (s.id.endsWith(first.nurseryId)) expect(epoch).toBe(first.epoch);
        else expect(epoch).toBeGreaterThan(first.epoch + 80);
        let cp = genesisCheckpoint(s.env);
        expect(cp.lineages).toMatchObject([{ rootId: LIFE.baseCellId, parentId: first.lineageId }]);
        let emptied = 0;
        for (let i = 0; i < 4000; i++) {
          cp = stepCheckpoint(cp, s.env);
          if (cp.lineages.length === 1 && cp.lineages[0].bornEpoch === cp.epoch && cp.lineages[0].parentId === first.lineageId) emptied++;
        }
        expect(emptied, s.id).toBeLessThan(40);
        expect(cp.speciations, s.id).toBeGreaterThan(0);
      }
    });

    it("keeps step with the Earth's epochs, as finding a species again needs", () => {
      expect((LIFE.genesisS - LIFE_GENESIS_S) % EPOCH_SECONDS).toBe(0);
    });
  });
});
