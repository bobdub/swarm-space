import { describe, expect, it } from 'vitest';
import { EARTH_EPOCH_MS, EARTH_RADIUS, getEarthPoseAt, type Vec3 } from '../../earth';
import { PLANETS, planetPose } from '../../planets';
import { POOL_BED_M, POOL_DEPTH_M, POOL_RIM_M, POOL_WATER_M, VERDANE_POOLS } from '../../verdanePools';
import { EPOCH_SECONDS, EPOCH_TICKS, FOUNDER_CELLS, LIFE_GENESIS_S, NURSERY_RADIUS_M } from '../constants';
import { lightAt, solarHourOf } from '../environment';
import { NurseryLife, lifeClockAt } from '../lifecycle';
import { genesisCheckpoint, stepCheckpoint } from '../lineage';
import { arcM, bearing } from '../nurseries';
import {
  VERDANE_FIRST_ROOTED, VERDANE_FIRST_WALKER, VERDANE_GENESIS_S, VERDANE_LIFE, getPlanetLife, getVerdaneLandLife, getVerdanePoolLife, lifeOn,
} from '../planetSites';
import { findFirstPlant, isMushroom } from '../firstPlant';
import { DERIVED, derive } from '../model';
import { findFirstWalker } from '../firstWalker';

const R = PLANETS.verdane.radius;
const ground = PLANETS.verdane.globe.groundAt;
const sites = getVerdanePoolLife();
const round = (i: number, m: number, k: number, of = 48) => {
  const s = sites[i];
  const b = bearing(s.e1, s.e2, k, of);
  const v = s.home.map((x, j) => x + (b[j] * m) / R);
  const l = Math.hypot(...v);
  return v.map((x) => x / l) as Vec3;
};
const each = Array.from({ length: 48 }, (_, k) => k);

describe("Verdane's pools", () => {
  it('hold their water: a level bed under every cell, and ground all round above the surface', () => {
    VERDANE_POOLS.forEach((p, i) => {
      for (const m of [0, 3, 6, NURSERY_RADIUS_M]) for (const k of each) expect(p.level - ground(round(i, m, k))).toBeCloseTo(POOL_DEPTH_M, 1);
      // Every way out crosses a shore before the water laid down ends, and there is none further on.
      for (const k of each) {
        const heights = Array.from({ length: POOL_WATER_M - POOL_BED_M + 1 }, (_, j) => ground(round(i, POOL_BED_M + j, k)) - p.level);
        expect(Math.max(...heights), `${p.id} ${k}`).toBeGreaterThan(0.05);
        const shore = heights.findIndex((h) => h > 0);
        expect(heights.slice(shore).every((h) => h > 0), `${p.id} ${k}`).toBe(true);
        expect(ground(round(i, POOL_WATER_M, k))).toBeGreaterThan(p.level);
      }
    });
    expect(POOL_WATER_M).toBeGreaterThan(POOL_RIM_M);
  });

  it('lie far apart, on low, middle and high ground', () => {
    for (const a of sites) for (const b of sites) if (a !== b) expect((arcM(a.home, b.home) * R) / EARTH_RADIUS).toBeGreaterThan(400);
    expect(new Set(VERDANE_POOLS.map((p) => Math.round(p.level / 9))).size).toBe(3);
  });
});

describe("Verdane's first cells", () => {
  it("begin at midnight on New Year's Day in New Zealand, all from Verdane's own first cell", () => {
    expect(EARTH_EPOCH_MS + VERDANE_GENESIS_S * 1000).toBe(Date.UTC(2026, 11, 31, 11));
    expect(lifeClockAt(VERDANE_GENESIS_S - 1, VERDANE_LIFE).alive).toBe(false);
    expect(new Set(sites.map((s) => s.env.seed)).size).toBe(sites.length);
    for (const s of sites) {
      expect(genesisCheckpoint(s.env).lineages).toMatchObject([{ rootId: VERDANE_LIFE.baseCellId }]);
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
      const seconds = VERDANE_GENESIS_S + e * 600;
      const pose = getEarthPoseAt(seconds);
      const p = planetPose('verdane', pose);
      const to = [0, 1, 2].map((k) => pose.sun[k] - p.at[k]);
      const up = [0, 1, 2].map((k) => p.x[k] * s.home[0] + p.y[k] * s.home[1] + p.z[k] * s.home[2]);
      const high = (to[0] * up[0] + to[1] * up[1] + to[2] * up[2]) / Math.hypot(...to);
      const hour = solarHourOf(s.env, e, 0);
      // Well into the day or the night by its clock; the seasons move dawn and dusk.
      if (hour > 9.5 && hour < 14.5) expect(high, `${s.id} ${hour}`).toBeGreaterThan(0);
      if (hour < 2.5 || hour > 21.5) { expect(high, `${s.id} ${hour}`).toBeLessThan(0); expect(lightAt(s.env, e, 0)).toBe(0); }
    }
  });

  it('are found only from Verdane', () => {
    const n = sites[1].home;
    expect(lifeOn('verdane', n, 170).near.map((s) => s.id)).toEqual([sites[1].id, `shore-${sites[1].id}`, `meadow-${sites[1].id}`]);
    expect(lifeOn('verdane', n, 170).life).toBe(VERDANE_LIFE);
    for (const w of ['moon', 'cindra', 'nivara'] as const) expect(lifeOn(w, n, 1e6).near).toEqual([]);
    expect(lifeOn('earth', n, 1e6).near.some((s) => s.env.world)).toBe(false);
  });
});

describe('life on the land of Verdane', () => {
  const at = (s: (typeof sites)[number], m: number, k: number) => {
    const b = bearing(s.e1, s.e2, k, 48);
    const v = s.home.map((x, j) => x + (b[j] * m) / R);
    const l = Math.hypot(...v);
    return v.map((x) => x / l) as Vec3;
  };

  it('comes from the first bodies in any pool that could live there', () => {
    expect(findFirstPlant(sites, 3000)).toEqual(VERDANE_FIRST_ROOTED);
    expect(findFirstWalker(sites, 7200)).toEqual(VERDANE_FIRST_WALKER);
    const day = (epoch: number) => new Date(EARTH_EPOCH_MS + (VERDANE_GENESIS_S + epoch * EPOCH_SECONDS) * 1000).toISOString().slice(0, 10);
    expect([day(VERDANE_FIRST_ROOTED.epoch), day(VERDANE_FIRST_WALKER.epoch)]).toEqual(['2027-01-12', '2027-02-17']);
    // It lives on what others leave: the land of Verdane begins with a mushroom, not a plant.
    const d = new Float64Array(DERIVED);
    derive(Float64Array.from(VERDANE_FIRST_ROOTED.genome), 0, getVerdaneLandLife()[1].env, d, 0);
    expect(isMushroom(d)).toBe(true);
  }, 30_000);

  it('stands on dry, level ground by its pool, no two places in one', () => {
    const land = getVerdaneLandLife();
    expect(land).toHaveLength(10);
    for (const s of land) {
      const heights = [0, 5, NURSERY_RADIUS_M].flatMap((m) => each.map((k) => ground(at(s, m, k))));
      expect(Math.min(...heights) - s.on!.water, s.id).toBeGreaterThan(0.05);
      expect(Math.max(...heights) - Math.min(...heights), s.id).toBeLessThan(0.6);
    }
    const all = getPlanetLife();
    for (const a of all) for (const b of all) {
      if (a !== b) expect((arcM(a.home, b.home) * R) / EARTH_RADIUS, `${a.id} ${b.id}`).toBeGreaterThan(2 * NURSERY_RADIUS_M);
    }
  });

  it('is settled first by its own pool and last behind the cliffs, and never lies empty for long', () => {
    for (const s of getVerdaneLandLife()) {
      const first = s.env.rooted ? VERDANE_FIRST_ROOTED : VERDANE_FIRST_WALKER;
      const { epoch } = s.env.founder!;
      if (s.id.endsWith(first.nurseryId)) expect(epoch).toBe(first.epoch);
      else expect(epoch).toBeGreaterThan(first.epoch + 80);
      let cp = genesisCheckpoint(s.env);
      expect(cp.lineages).toMatchObject([{ rootId: VERDANE_LIFE.baseCellId, parentId: first.lineageId }]);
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
    expect((VERDANE_GENESIS_S - LIFE_GENESIS_S) % EPOCH_SECONDS).toBe(0);
  });
});
