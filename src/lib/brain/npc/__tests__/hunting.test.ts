import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EARTH_EPOCH_MS, GAME_DAY_SECONDS } from '@/lib/brain/earth';
import { HEN_CATCH_REACH_M, HEN_EVENT_ANCHOR, flockOf, getHens, henPoseAt, isHenAway, _resetChickensForTest } from '@/lib/brain/land/chickens';
import { arcMetres } from '@/lib/brain/sea/seaLife';
import { listNatureEvents, recordNatureEvent, _resetNatureEventsForTest } from '@/lib/world/natureEventsStore';
import { onHomeIsland, villageNormal } from '../homeIsland';
import { landHen, stalkCatch, type HenCatch } from '../henCatch';
import { seedFromString } from '../personalitySeed';
import { INITIAL_NPCS } from '../seedCommunity';
import { isClear } from '../villagePaths';
import { stalkAt, villagePlan, villagerSeconds, type VillagerRef } from '../villageSchedule';

const SPEED = 4.8;
/** A quarter of a solar hour: one stalk. */
const STALK_S = GAME_DAY_SECONDS / 96;
const DAY = 2600;
const DAYS = 4;
const villagers = INITIAL_NPCS.map((n) => ({ name: n.name, seed: seedFromString(n.baseString) }));

/** The end of every stalk of `days` days, with what was caught on it. */
function stalks(): Array<{ v: VillagerRef; end: number; meetAt: number; caught: HenCatch | null }> {
  const out: ReturnType<typeof stalks> = [];
  for (const v of villagers) for (let q = 0; q < DAYS * 96; q++) {
    const end = villagerSeconds(v.name, DAY * 24 + q / 4) + STALK_S - 1;
    const s = stalkAt(v, end);
    if (s) out.push({ v, end, meetAt: s.meetAt, caught: stalkCatch(v, end, SPEED) });
  }
  return out;
}

describe('hunting', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(EARTH_EPOCH_MS + villagerSeconds('Aria', (DAY + 2) * 24) * 1000);
    _resetNatureEventsForTest();
    _resetChickensForTest();
  });
  afterEach(() => vi.useRealTimers());

  it('takes the hunter to where a real hen comes by, on dry open ground of the island', () => {
    const all = stalks();
    expect(all.length).toBeGreaterThan(40);
    const flocks = new Set<string>();
    for (const { v, meetAt } of all) {
      const { hen } = stalkAt(v, meetAt)!;
      const p = villagePlan(v, meetAt, SPEED);
      expect(p.drive).toBe('hunt');
      expect(p.siteId).toBe(`hunt:${hen.flock}`);
      expect(onHomeIsland(p.tx, p.tz) && isClear(p)).toBe(true);
      expect(hen.rooster).toBe(false);
      if (p.arrived) expect(arcMetres(villageNormal(p.tx, p.tz), henPoseAt(hen, meetAt).n)).toBeLessThan(HEN_CATCH_REACH_M);
      flocks.add(hen.flock);
    }
    expect(flocks.size).toBeGreaterThan(1);
    // The walk over is nearly always done before she comes.
    expect(all.filter(({ v, meetAt }) => villagePlan(v, meetAt, SPEED).arrived).length).toBeGreaterThan(all.length * 0.9);
  });

  it('catches one now and then, as one event for everybody, and she is gone', () => {
    const all = stalks();
    const got = all.filter((s) => s.caught);
    expect(got.length).toBeGreaterThan(all.length * 0.15);
    expect(got.length).toBeLessThan(all.length * 0.45);
    const { v, end, caught } = got[0];
    expect(landHen(v, caught!.at - 1, SPEED)).toBeNull();
    expect(landHen(v, caught!.at, SPEED)).toEqual(caught);
    // Seen again, or by another device: still the one event.
    expect(landHen(v, end, SPEED)).toEqual(caught);
    const events = listNatureEvents(HEN_EVENT_ANCHOR);
    expect(events.map((e) => [e.kind, e.blockId, e.at])).toEqual([['hen-caught', caught!.hen.id, caught!.ms]]);
    expect(isHenAway(caught!.hen.id, caught!.ms + 1000)).toBe(true);
  });

  it('gets nothing when a player took her first, and leaves the last hen of a flock', () => {
    const { v, caught } = stalks().find((s) => s.caught)!;
    const { hen, at, ms } = caught!;
    recordNatureEvent('hen-caught', hen.id, HEN_EVENT_ANCHOR, 0, 0, ms - 30_000);
    expect(landHen(v, at + 1, SPEED)).toBeNull();
    _resetNatureEventsForTest();
    _resetChickensForTest();
    for (const h of flockOf(getHens().find((x) => x.id === hen.id)!)) {
      if (h.id !== hen.id && !h.rooster) recordNatureEvent('hen-caught', h.id, HEN_EVENT_ANCHOR, 0, 0, ms - 30_000);
    }
    expect(landHen(v, at + 1, SPEED)).toBeNull();
  });
});
