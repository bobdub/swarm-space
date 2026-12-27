import { describe, expect, it } from 'vitest';
import { GAME_DAY_SECONDS } from '@/lib/brain/earth';
import { SURPLUS_KEEPS_DAYS, surplusDeliveries } from '../villageSurplus';
import { villagerClock, villagerSeconds, villageNoonSeconds } from '../villageSchedule';
import { INITIAL_NPCS } from '../seedCommunity';
import { homeHutSpots, homePlots } from '../villageHomeSlots';
import { HUT_ROOF_R } from '../villageHomeShape';
import { workshopSite } from '../villageCraftYard';
import { onVillagePlot, VILLAGE_CENTRE } from '../villageSite';
import { VILLAGE_STAND_CLEAR_M, VILLAGE_STAND_SITE } from '../villageStandSite';

/** A noon well after every founder's home was finished. */
const NOW = villageNoonSeconds() + Math.ceil(1.9e9 / GAME_DAY_SECONDS) * GAME_DAY_SECONDS;

describe('the vegetables the village can spare', () => {
  it('turns villager hours back into the seconds they came from', () => {
    for (const { name } of INITIAL_NPCS) {
      const { day, hour } = villagerClock(name, NOW);
      expect(villagerSeconds(name, day * 24 + hour)).toBeCloseTo(NOW, 1);
    }
  });

  it('arrive once from every founder each solar day', () => {
    const day = surplusDeliveries(NOW - GAME_DAY_SECONDS, NOW);
    expect(day.length).toBeGreaterThanOrEqual(INITIAL_NPCS.length - 2);
    expect(day.length).toBeLessThanOrEqual(INITIAL_NPCS.length + 2);
    for (const d of day) expect(d.qty).toBeGreaterThanOrEqual(3);
  });

  it('are counted once however the time is cut up', () => {
    const from = NOW - GAME_DAY_SECONDS;
    const whole = surplusDeliveries(from, NOW);
    const parts = [0, 1, 2, 3].flatMap((i) =>
      surplusDeliveries(from + (i * GAME_DAY_SECONDS) / 4, from + ((i + 1) * GAME_DAY_SECONDS) / 4));
    expect(parts).toEqual(whole);
  });

  it('keep for a few days only', () => {
    const all = surplusDeliveries(0, NOW);
    expect(all.length).toBeLessThanOrEqual(INITIAL_NPCS.length * SURPLUS_KEEPS_DAYS);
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
