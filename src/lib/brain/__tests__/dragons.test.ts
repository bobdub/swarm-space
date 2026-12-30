import { describe, expect, it } from 'vitest';
import { EARTH_RADIUS, getEarthLocalSiteFrame, SHARED_VILLAGE_ISLAND_ANCHOR } from '../earth';
import { canLayDragonEgg, dragonFlightAt, dragonHabitat, dragonLivesAt, dragonRoostElevation, DRAGON_FERTILITY_S, DRAGON_GENESIS_S, DRAGON_INCUBATION_S, DRAGON_LAY_DELAY_S, DRAGON_LIFESPAN_S, DRAGON_PERIOD_S, DRAGON_REPLACEMENT_S, DRAGON_ROOST_TOP_M, DRAGON_YEAR_S, farthestPole } from '../dragons';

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
});