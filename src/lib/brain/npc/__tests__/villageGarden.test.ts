import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/time/networkClock', () => ({ networkNow: () => Date.now() }));

import { GAME_DAY_SECONDS } from '@/lib/brain/earth';
import { listResourceSites } from '@/lib/world/baseResources';
import { gardenWork } from '@/lib/world/wetWork';
import { INITIAL_NPCS } from '../seedCommunity';
import { seedFromString } from '../personalitySeed';
import { gardenAt, harvestAt, pickingHours } from '../villageGarden';
import { BUILD_EVENINGS, firstBuildDay, homeSpot, villageNoonSeconds, villagePlan, villagerClock, villagerDay } from '../villageSchedule';
import { gardenSpot, homeHutSpots } from '../villageHomeSlots';
import { HUT_R, VEG_BED } from '../villageHomeShape';
import { WORKSHOP_CLEAR_M, workshopSite } from '../villageCraftYard';
import { hutPlacement } from '../villageHomes';
import { isClear } from '../villagePaths';
import { onVillagePlot } from '../villageSite';
import { getInventory, _resetChemistryForTest } from '../npcChemistry';
import type { Npc } from '../npcTypes';

const SPEED = 4.8;
const starters = INITIAL_NPCS.map((s) => ({ name: s.name, seed: seedFromString(s.baseString) }));

/** Epoch seconds of `hours` (since day 0) on the villager's own clock. */
function atHours(name: string, hours: number): number {
  const t0 = villageNoonSeconds();
  const c = villagerClock(name, t0);
  return t0 + ((hours - c.day * 24 - c.hour) / 24) * GAME_DAY_SECONDS;
}

describe('village gardens', () => {
  beforeEach(() => _resetChemistryForTest());

  it('has every villager pick a ripe bed behind its home once a day', () => {
    for (const v of starters) {
      const first = firstBuildDay(v.name) + BUILD_EVENINGS;
      // The first morning there is nothing to pick yet, only planting.
      expect(gardenAt(v, atHours(v.name, pickingHours(v, first)!.from + 0.1))).toMatchObject({ growth: 0, picking: false });
      for (let day = first + 1; day < first + 25; day++) {
        const pick = pickingHours(v, day)!;
        expect(pick, `${v.name} day ${day}`).not.toBeNull();
        const ripe = gardenAt(v, atHours(v.name, pick.from - 0.01))!;
        expect(ripe).toMatchObject({ growth: 1, picked: 0, picking: false });
        const mid = atHours(v.name, (pick.from + pick.to) / 2);
        const picking = gardenAt(v, mid)!;
        expect(picking).toMatchObject({ growth: 1, picking: true, crop: ripe.crop });
        expect(picking.picked).toBeCloseTo(0.5, 3);
        // The owner is really there, doing it.
        const plan = villagePlan(v, mid, SPEED);
        expect(plan).toMatchObject({ drive: 'grow', arrived: true });
        const { stand } = gardenSpot(v.name);
        expect(Math.hypot(plan.tx - stand.tx, plan.tz - stand.tz)).toBeLessThan(1e-9);
        // Replanted, and growing through the day.
        const after = gardenAt(v, atHours(v.name, pick.to + 0.01))!;
        const later = gardenAt(v, atHours(v.name, pick.to + 6))!;
        expect(after.growth).toBeLessThan(0.01);
        expect(later.growth).toBeGreaterThan(after.growth);
        expect(later.growth).toBeLessThan(1);
      }
    }
  });

  it('fills the crate as the bed is picked and empties it meal by meal', () => {
    for (const v of starters) {
      const first = firstBuildDay(v.name) + BUILD_EVENINGS;
      // Planted for the first time, nothing harvested yet.
      expect(harvestAt(v, atHours(v.name, pickingHours(v, first)!.to + 1))).toBeNull();
      for (let day = first + 1; day < first + 12; day++) {
        const pick = pickingHours(v, day)!;
        const next = pickingHours(v, day + 1)!;
        const ripe = gardenAt(v, atHours(v.name, pick.from - 0.01))!;
        const half = harvestAt(v, atHours(v.name, (pick.from + pick.to) / 2))!;
        expect(half.crop).toBe(ripe.crop);
        expect(half.left).toBeCloseTo(0.5, 3);
        const full = harvestAt(v, atHours(v.name, pick.to + 0.001))!;
        expect(full.crop).toBe(ripe.crop);
        expect(full.left).toBeGreaterThan(0.99);
        let prev = 1;
        for (let h = pick.to + 0.001; h < next.from; h += 0.25) {
          const crate = harvestAt(v, atHours(v.name, h))!;
          expect(crate.crop).toBe(ripe.crop);
          expect(crate.left).toBeLessThanOrEqual(prev + 1e-9);
          // It only goes down while the owner is eating.
          if (crate.left < prev - 1e-6) {
            const ate = [h - 0.25, h].some((x) => villagePlan(v, atHours(v.name, x), SPEED).drive === 'eat');
            expect(ate, `${v.name} ${h}`).toBe(true);
          }
          prev = crate.left;
        }
        expect(harvestAt(v, atHours(v.name, next.from - 0.001))!.left).toBeLessThan(0.02);
      }
    }
  });

  it('leaves the rest of the working day to other work', () => {
    for (const v of starters) {
      const first = firstBuildDay(v.name) + BUILD_EVENINGS;
      const drives = Array.from({ length: 10 }, (_, k) => villagerDay(v, first + k).map((s) => s.drive)).flat();
      expect(drives.some((d) => d === 'hunt' || d === 'fish'), v.name).toBe(true);
      expect(drives).toContain('explore');
    }
  });

  it('lays no garden before the home is finished', () => {
    const v = starters[0];
    expect(gardenAt(v, atHours(v.name, (firstBuildDay(v.name) + 1) * 24 + 12))).toBeNull();
  });

  it('keeps the bed behind the home, on the plot and clear of everything else', () => {
    const w = workshopSite();
    const huts = homeHutSpots();
    for (const h of huts) {
      expect(onVillagePlot(h.x, h.z, -VEG_BED.outer)).toBe(true);
      expect(Math.hypot(h.x - w.tx, h.z - w.tz)).toBeGreaterThan(VEG_BED.outer + WORKSHOP_CLEAR_M);
      for (const o of huts) if (o !== h) expect(Math.hypot(h.x - o.x, h.z - o.z)).toBeGreaterThan(VEG_BED.outer * 2 + 0.5);
      for (const s of listResourceSites()) expect(Math.hypot(h.x - s.tx, h.z - s.tz)).toBeGreaterThan(VEG_BED.outer);
    }
    for (const { name } of starters) {
      const hut = hutPlacement(name);
      const door = homeSpot(name);
      const { stand, gate } = gardenSpot(name);
      // Behind: further from the door step than the hut's own middle.
      expect(Math.hypot(stand.tx - door.tx, stand.tz - door.tz)).toBeGreaterThan(Math.hypot(hut.tx - door.tx, hut.tz - door.tz));
      // The strip from the gate to the stand runs outside the wall and inside the bed.
      for (let i = 0; i <= 10; i++) {
        const p = { tx: gate.tx + (stand.tx - gate.tx) * i / 10, tz: gate.tz + (stand.tz - gate.tz) * i / 10 };
        const r = Math.hypot(p.tx - hut.tx, p.tz - hut.tz);
        expect(r).toBeGreaterThan(HUT_R + 0.3);
        expect(r).toBeLessThan(VEG_BED.inner);
      }
      expect(isClear(gate)).toBe(true);
    }
  });

  it('brings in food only while picking', () => {
    const npc = { id: 'npc-g', name: 'G', skills: {} } as unknown as Npc;
    const food = getInventory(npc.id).food;
    expect(gardenWork(npc, false)).toEqual({ ok: true, verb: 'grow' });
    expect(getInventory(npc.id).food).toBe(food);
    expect(gardenWork(npc, true).gained).toEqual({ kind: 'food', qty: 1 });
    expect(getInventory(npc.id).food).toBe(food + 1);
  });
});
