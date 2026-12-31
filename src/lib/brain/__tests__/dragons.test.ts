import { describe, expect, it } from 'vitest';
import { EARTH_RADIUS, getEarthLocalSiteFrame, SHARED_VILLAGE_ISLAND_ANCHOR } from '../earth';
import { canLayDragonEgg, DRAGON_CYCLE_S, DRAGON_EGG_XZ, DRAGON_ROOST_VISIT_S, dragonFlightAt, dragonHabitat, dragonLivesAt, dragonRoostElevation, DRAGON_FERTILITY_S, DRAGON_GENESIS_S, DRAGON_INCUBATION_S, DRAGON_LAY_DELAY_S, DRAGON_LIFESPAN_S, DRAGON_OUTING_S, DRAGON_PERIOD_S, DRAGON_REPLACEMENT_S, DRAGON_ROOST_TOP_M, DRAGON_YEAR_S, farthestPole } from '../dragons';
import { DRAGON_NEST_XZ, DRAGON_ROOST_BLOCKS } from '../dragonRoost';
import { buildDragonGeometry, DRAGON_HIP_Y, DRAGON_LEG_TUCK } from '@/components/brain/dragonGeometry';
import { EMBER_ISLE_CENTRE } from '../emberIsle/emberIsleSite';
import { groundElevationAt } from '../groundHeight';

describe('polar dragons', () => {
  it('selects the pole farthest from the actual village, South on this Earth', () => {
    const village = getEarthLocalSiteFrame(SHARED_VILLAGE_ISLAND_ANCHOR).normal;
    expect(dragonHabitat()).toEqual([0, -1, 0]);
    expect(EARTH_RADIUS * Math.acos(-village[1])).toBeGreaterThan(EARTH_RADIUS * Math.acos(village[1]));
    expect(farthestPole([0, -1, 0])).toEqual([0, 1, 0]);
    expect(farthestPole([1, 0, 0])).toEqual([0, -1, 0]);
  });
  it('starts both adults together and creates no life before genesis', () => {
    expect(dragonLivesAt(DRAGON_GENESIS_S - 1)).toEqual([]);
    expect(dragonLivesAt(DRAGON_GENESIS_S).filter(d => d.alive)).toHaveLength(2);
    expect(dragonLivesAt(NaN)).toEqual([]);
  });
  it('only permits one survivor with stored fertilization within 100 game years to lay', () => {
    expect(canLayDragonEgg(1, DRAGON_FERTILITY_S, false)).toBe(true);
    expect(canLayDragonEgg(1, DRAGON_FERTILITY_S + 1, false)).toBe(false);
    expect(canLayDragonEgg(2, 0, false)).toBe(false);
    expect(canLayDragonEgg(0, 0, false)).toBe(false);
    expect(canLayDragonEgg(1, 0, true)).toBe(false);
  });
  it('lays only after a death and hatches only while one dragon remains', () => {
    const death = DRAGON_GENESIS_S + DRAGON_LIFESPAN_S - 80 * DRAGON_YEAR_S;
    expect(dragonLivesAt(death).filter(d => d.alive)).toHaveLength(1);
    expect(dragonLivesAt(death).some(d => d.egg)).toBe(false);
    expect(dragonLivesAt(death + DRAGON_LAY_DELAY_S).filter(d => d.egg)).toHaveLength(1);
    expect(dragonLivesAt(death + DRAGON_LAY_DELAY_S + DRAGON_INCUBATION_S - 1).filter(d => d.alive)).toHaveLength(1);
    const hatched = dragonLivesAt(death + DRAGON_REPLACEMENT_S);
    expect(hatched.filter(d => d.alive)).toHaveLength(2);
    expect(hatched.some(d => d.egg)).toBe(false);
    expect(hatched[0].ageS).toBe(0);
  });
  it('never exceeds two dragons or one egg across thousands of years and boundary events', () => {
    for (let cycle = 0; cycle < 100; cycle++) {
      for (const age of [80, 1]) {
        const death = DRAGON_GENESIS_S + DRAGON_LIFESPAN_S - age * DRAGON_YEAR_S + cycle * DRAGON_PERIOD_S;
        for (const dt of [-1, 0, DRAGON_LAY_DELAY_S, DRAGON_REPLACEMENT_S - 1, DRAGON_REPLACEMENT_S, DRAGON_PERIOD_S - 1]) {
          const lives = dragonLivesAt(death + dt);
          const living = lives.filter(d => d.alive).length;
          expect(living).toBeGreaterThanOrEqual(1);
          expect(living).toBeLessThanOrEqual(2);
          expect(lives.filter(d => d.egg).length).toBeLessThanOrEqual(1);
          if (lives.some(d => d.egg)) expect(living).toBe(1);
        }
      }
    }
  });
  it('reconstructs exactly after skipped frames and makes hatchlings smaller', () => {
    const now = DRAGON_GENESIS_S + 1200 * DRAGON_YEAR_S;
    const expected = dragonLivesAt(now);
    dragonLivesAt(DRAGON_GENESIS_S);
    expect(dragonLivesAt(now)).toEqual(expected);
    const adult = dragonLivesAt(DRAGON_GENESIS_S)[0];
    expect(dragonFlightAt(adult, now)).toEqual(dragonFlightAt(adult, now));
    expect(dragonFlightAt({ ...adult, generation: 1, ageS: 0 }, now).scale).toBeLessThan(dragonFlightAt(adult, now).scale);
  });
  it('registers a bounded physical roost, never a planet-wide floor', () => {
    expect(dragonRoostElevation([0, -1, 0], [0, -1, 0])).toBe(DRAGON_ROOST_TOP_M);
    expect(dragonRoostElevation([0, 1, 0], [0, -1, 0])).toBeNull();
    expect(dragonRoostElevation([1, 0, 0], [0, -1, 0])).toBeNull();
  });

  describe('roosting', () => {
    const start = DRAGON_GENESIS_S + 11 * 86400;
    const STEP = 0.25;
    const lives = dragonLivesAt(start);
    const times = Array.from({ length: Math.ceil(DRAGON_CYCLE_S / STEP) }, (_, i) => start + i * STEP);

    it('brings each dragon down to the nest once a cycle, one at a time', () => {
      const rests = [0, 0];
      const landings = [0, 0];
      let before = lives.map(l => dragonFlightAt(l, start - STEP).resting);
      for (const t of times) {
        const now = lives.map(l => dragonFlightAt(l, t).resting);
        expect(now.filter(Boolean).length).toBeLessThan(2);
        now.forEach((r, i) => { if (r) rests[i] += STEP; if (r && !before[i]) landings[i]++; });
        before = now;
      }
      expect(landings).toEqual([1, 1]);
      for (const r of rests) { expect(r).toBeGreaterThan(480); expect(r).toBeLessThan(DRAGON_ROOST_VISIT_S); }
    });

    it('lies in the nest on the rock with its wings folded, and an egg fits before it', () => {
      for (const life of lives) {
        const deep = times.map(t => dragonFlightAt(life, t)).filter(f => f.fold === 1);
        expect(deep.length).toBeGreaterThan(0);
        for (const f of deep) {
          expect(Math.hypot(f.x - DRAGON_NEST_XZ[0], f.z - DRAGON_NEST_XZ[1])).toBeLessThan(5);
          // The body reaches 2.2 m below its middle: on the rock, not in it and not over it.
          expect(f.y - DRAGON_ROOST_TOP_M - 2.2).toBeGreaterThan(0);
          expect(f.y - DRAGON_ROOST_TOP_M - 2.2).toBeLessThan(0.3);
          const ahead = [-Math.sin(f.heading), -Math.cos(f.heading)];
          const d = (DRAGON_EGG_XZ[0] - f.x) * ahead[0] + (DRAGON_EGG_XZ[1] - f.z) * ahead[1];
          expect(d).toBeGreaterThan(5.2 + 1.15); // past its breast
        }
      }
      expect(Math.hypot(DRAGON_EGG_XZ[0] - DRAGON_NEST_XZ[0], DRAGON_EGG_XZ[1] - DRAGON_NEST_XZ[1])).toBeLessThan(5.5 - 1.15);
    });

    it('keeps its claws on the rock, never in it, while it lies down and gets up', () => {
      const { legs } = buildDragonGeometry();
      legs.computeBoundingBox();
      const reach = -legs.boundingBox!.min.y;
      for (const life of lives) for (const t of times) {
        const f = dragonFlightAt(life, t);
        if (!f.resting) continue;
        const claws = f.y + DRAGON_HIP_Y - reach * (1 - DRAGON_LEG_TUCK * f.fold) - DRAGON_ROOST_TOP_M;
        expect(claws).toBeGreaterThan(-0.12); // a breath's worth
        expect(claws).toBeLessThan(0.3);
      }
    });

    it("flies each dragon round Ember's Brew once a cycle, in sight of the village and well over it", () => {
      const pole = dragonHabitat();
      const eye = EMBER_ISLE_CENTRE.map(v => v * (EARTH_RADIUS + groundElevationAt(EMBER_ISLE_CENTRE) + 2));
      const inSight = times.map(t => lives.map(l => {
        const f = dragonFlightAt(l, t);
        const p = [f.x * pole[1], (EARTH_RADIUS + f.y) * pole[1], f.z];
        const r = Math.hypot(...p);
        const cos = (p[0] * eye[0] + p[1] * eye[1] + p[2] * eye[2]) / r / Math.hypot(...eye);
        const seen = Math.acos(cos) < Math.acos(EARTH_RADIUS / r) + Math.acos(EARTH_RADIUS / Math.hypot(...eye));
        if (Math.acos(cos) * EARTH_RADIUS < 190) expect(r - EARTH_RADIUS).toBeGreaterThan(60);
        return seen;
      }));
      for (const slot of [0, 1]) {
        const seconds = inSight.filter(s => s[slot]).length * STEP;
        expect(seconds).toBeGreaterThan(180);
        expect(seconds).toBeLessThan(DRAGON_OUTING_S);
      }
      expect(inSight.some(s => s[0] && s[1])).toBe(false); // they take turns at it
    });

    it('never jumps or spins, and keeps clear of the stones and the rock', () => {
      for (const life of lives) {
        let last = dragonFlightAt(life, start - STEP);
        for (const t of times) {
          const f = dragonFlightAt(life, t);
          expect(Math.hypot(f.x - last.x, f.y - last.y, f.z - last.z) / STEP).toBeLessThan(16);
          const turn = Math.atan2(Math.sin(f.heading - last.heading), Math.cos(f.heading - last.heading));
          expect(Math.abs(turn) / STEP).toBeLessThan(0.6);
          expect(Math.abs(f.wing - last.wing)).toBeLessThan(0.35);
          if (Math.hypot(f.x, f.z) > 250) { last = f; continue; } // out over the sea
          expect(f.y - DRAGON_ROOST_TOP_M).toBeGreaterThan(2.2);
          for (const b of DRAGON_ROOST_BLOCKS) {
            const gap = Math.hypot(Math.max(0, Math.abs(f.x - b.x) - b.halfX), Math.max(0, Math.abs(f.z - b.z) - b.halfZ), Math.max(0, f.y - DRAGON_ROOST_TOP_M - b.top));
            expect(gap).toBeGreaterThan(f.resting ? 8 : 18 * Math.min(1, (f.y - DRAGON_ROOST_TOP_M) / 40));
          }
          last = f;
        }
      }
    });
  });
});
