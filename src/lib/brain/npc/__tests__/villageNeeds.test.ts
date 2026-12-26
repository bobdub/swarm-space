import { describe, it, expect } from 'vitest';
import { dayNeeds, segmentAt, workDrives, DAWN_H, NIGHT_REST_H, _resetVillageNeedsForTest } from '../villageNeeds';
import { INITIAL_NPCS } from '../seedCommunity';
import { seedFromString } from '../personalitySeed';

const DAYS = [3, 40, 41, 900];
const villagers = INITIAL_NPCS.map((s) => ({ name: s.name, seed: seedFromString(s.baseString) }));
const WORK = new Set(['gather', 'hunt', 'fish', 'craft', 'grow']);

describe('villagers act on their needs', () => {
  it('drinks only when thirsty and eats only when hungry', () => {
    for (const v of villagers) for (const day of DAYS) {
      const segs = dayNeeds(v.name, v.seed, day, []);
      const drinks = segs.filter((s) => s.drive === 'drink');
      const meals = segs.filter((s) => s.drive === 'eat');
      expect(drinks.length).toBeGreaterThanOrEqual(2);
      expect(meals.length).toBeGreaterThanOrEqual(2);
      for (const s of drinks) expect(s.needs.thirst).toBeGreaterThan(0.3);
      for (const s of meals) expect(s.needs.hunger).toBeGreaterThan(0.3);
    }
  });

  it('leaves a spring or a meal with the need met', () => {
    for (const v of villagers) for (const day of DAYS) {
      const segs = dayNeeds(v.name, v.seed, day, []);
      segs.forEach((s, i) => {
        const next = segs[i + 1];
        if (!next) return;
        if (s.drive === 'drink') expect(next.needs.thirst).toBeLessThan(0.15);
        if (s.drive === 'eat') expect(next.needs.hunger).toBeLessThan(0.15);
      });
    }
  });

  it('sleeps through the dark and wakes rested', () => {
    for (const v of villagers) for (const day of DAYS) {
      const segs = dayNeeds(v.name, v.seed, day, []);
      expect(segs[0].drive).toBe('rest');
      expect(segs[segmentAt(segs, 3)].drive).toBe('rest');
      const woke = segs[1];
      expect(woke.start).toBeGreaterThanOrEqual(DAWN_H);
      expect(woke.needs.fatigue).toBeLessThan(segs[0].needs.fatigue);
      expect(segs[segs.length - 1].drive).toBe('rest');
      expect(segs[segs.length - 1].start).toBeGreaterThanOrEqual(NIGHT_REST_H - 0.5);
    }
  });

  it('goes after food when it starts work hungry', () => {
    let hungryStarts = 0;
    for (const v of villagers) for (const day of DAYS) {
      const segs = dayNeeds(v.name, v.seed, day, []);
      const garden = segs.find((s) => s.drive === 'grow'); // its own vegetables are food too
      expect(garden).toBeDefined();
      for (const s of segs) {
        if (!WORK.has(s.drive) || s.needs.hunger < 0.3 || s === garden) continue;
        hungryStarts += 1;
        expect(['hunt', 'fish']).toContain(s.drive);
      }
    }
    expect(hungryStarts).toBeGreaterThan(0);
  });

  it('does both of its kinds of work over two days', () => {
    for (const v of villagers) {
      const done = new Set([40, 41].flatMap((d) => dayNeeds(v.name, v.seed, d, []).map((s) => s.drive)));
      const [a, b] = workDrives(v.seed);
      expect(done.has(a)).toBe(true);
      expect(done.has(b)).toBe(true);
    }
  });

  it('does not feed the whole village at the same hour', () => {
    for (const day of DAYS) {
      for (let h = 0; h < 24; h += 0.25) {
        const eating = villagers.filter((v) => {
          const segs = dayNeeds(v.name, v.seed, day, []);
          return segs[segmentAt(segs, h)].drive === 'eat';
        }).length;
        expect(eating).toBeLessThanOrEqual(villagers.length / 2);
      }
    }
  });

  it('still owes its unfinished home the evening: craft, then build', () => {
    for (const v of villagers) {
      const segs = dayNeeds(v.name, v.seed, 40, [
        { from: 18, to: 19.5, drive: 'craft' },
        { from: 19.5, to: 21.5, drive: 'build' },
      ]);
      expect(segs[segmentAt(segs, 18.5)]).toMatchObject({ drive: 'craft', duty: true });
      expect(segs[segmentAt(segs, 20)]).toMatchObject({ drive: 'build', duty: true });
    }
  });

  it('is the same day on every device: no memory of earlier calls or days', () => {
    const v = villagers[0];
    const first = dayNeeds(v.name, v.seed, 77, []);
    dayNeeds(v.name, v.seed, 76, []);
    _resetVillageNeedsForTest();
    expect(dayNeeds(v.name, v.seed, 77, [])).toEqual(first);
  });
});
