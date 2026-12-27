import { describe, expect, it } from 'vitest';
import { GAME_DAY_SECONDS } from '@/lib/brain/earth';
import { SURPLUS_GOODS, SURPLUS_KEEPS_DAYS, surplusDeliveries } from '../villageSurplus';
import { villagerClock, villagerSeconds, villageNoonSeconds } from '../villageSchedule';
import { INITIAL_NPCS } from '../seedCommunity';
import { homeHutSpots, homePlots } from '../villageHomeSlots';
import { HUT_ROOF_R } from '../villageHomeShape';
import { workshopSite } from '../villageCraftYard';
import { onVillagePlot, VILLAGE_CENTRE } from '../villageSite';
import { VILLAGE_STAND_CLEAR_M, VILLAGE_STAND_SITE } from '../villageStandSite';

/** A noon well after every founder's home was finished. */
const NOW = villageNoonSeconds() + Math.ceil(1.9e9 / GAME_DAY_SECONDS) * GAME_DAY_SECONDS;

describe('what the village can spare', () => {
  it('turns villager hours back into the seconds they came from', () => {
    for (const { name } of INITIAL_NPCS) {
      const { day, hour } = villagerClock(name, NOW);
      expect(villagerSeconds(name, day * 24 + hour)).toBeCloseTo(NOW, 1);
    }
  });

  it('arrive together once a solar day, a few vegetables from every founder and meat besides', () => {
    const day = surplusDeliveries('food', NOW - GAME_DAY_SECONDS, NOW);
    expect(day).toHaveLength(1);
    expect(day[0].qty).toBeGreaterThanOrEqual(3 * INITIAL_NPCS.length);
  });

  it('are counted once however the time is cut up', () => {
    const from = NOW - GAME_DAY_SECONDS;
    const whole = surplusDeliveries('wood', from, NOW);
    const parts = [0, 1, 2, 3].flatMap((i) =>
      surplusDeliveries('wood', from + (i * GAME_DAY_SECONDS) / 4, from + ((i + 1) * GAME_DAY_SECONDS) / 4));
    expect(parts).toEqual(whole);
  });

  it('include everything villagers gather, and never more of it in a day than the shelf holds', () => {
    expect([...SURPLUS_GOODS].sort()).toEqual(['clay', 'dirt', 'fibre', 'fish', 'food', 'stone', 'water', 'wood']);
    for (const good of SURPLUS_GOODS) {
      let sum = 0;
      for (let i = 0; i < 40; i++) {
        const now = NOW + i * GAME_DAY_SECONDS;
        const day = surplusDeliveries(good, now - GAME_DAY_SECONDS, now).reduce((n, d) => n + d.qty, 0);
        expect(day, good).toBeLessThanOrEqual(100);
        sum += day;
      }
      expect(sum / 40, good).toBeGreaterThan(2);
    }
  });

  it('keep for a few days only', () => {
    const all = surplusDeliveries('food', 0, NOW);
    expect(all).toHaveLength(SURPLUS_KEEPS_DAYS);
    expect(all[0].at).toBeGreaterThan(NOW - (SURPLUS_KEEPS_DAYS + 1) * GAME_DAY_SECONDS);
  });
});

describe('where the village stand stands', () => {
  it('is on the plot, clear of the circle, the homes, their door steps and the workshop', () => {
    const { tx, tz } = VILLAGE_STAND_SITE;
    const away = (x: number, z: number) => Math.hypot(x - tx, z - tz) - VILLAGE_STAND_CLEAR_M;
    expect(onVillagePlot(tx, tz)).toBe(true);
    expect(away(VILLAGE_CENTRE.tx, VILLAGE_CENTRE.tz)).toBeGreaterThan(5);
    for (const h of homeHutSpots()) expect(away(h.x, h.z)).toBeGreaterThan(HUT_ROOF_R + 1);
    for (const p of homePlots()) expect(away(p.tx, p.tz)).toBeGreaterThan(1);
    expect(away(workshopSite().tx, workshopSite().tz)).toBeGreaterThan(5);
  });
});
