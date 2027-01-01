import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/time/networkClock', () => ({ networkNow: () => Date.now() }));

import { BAR_FORWARD_M, BAR_HALF_D_M, BAR_HALF_W_M, BAR_RIGHT_M } from '@/lib/brain/barSite';
import { groundElevationAt } from '@/lib/brain/groundHeight';
import { TIDE_MIN_M } from '@/lib/brain/sea/seaSurface';
import { throughDoorway } from '@/lib/pub/pubArcade';
import { listWorkSites } from '@/lib/world/baseResources';
import { villageNormal } from '../homeIsland';
import { seedFromString } from '../personalitySeed';
import { INITIAL_NPCS } from '../seedCommunity';
import { POND_CENTRE, POND_RIM_M } from '@/lib/brain/nature/pond';
import { villageFeatures } from '../villageFeatures';
import { liveDay, newLife, type LifeState, type Night } from '../villageLife';
import { PUB_SITE_ID } from '../villagePub';
import {
  gatheredOn, keeperOn, lifeAt, pubCompany, villagePlan, villagerDay, villagerSeconds, _resetVillageScheduleForTest,
} from '../villageSchedule';
import { VILLAGE_RANGE_M, fromVillageCentre } from '../villageSite';

const SPEED = 4.8;
const villagers = INITIAL_NPCS.map((n) => ({ name: n.name, seed: seedFromString(n.baseString) }));
let first = 0;
while (keeperOn(first) === null) first += 1;

const hoursOf = (day: number, v: (typeof villagers)[number], is: (s: ReturnType<typeof villagerDay>[number]) => boolean) => {
  const segs = villagerDay(v, day, 'game');
  return segs.reduce((sum, s, i) => sum + (is(s) ? (segs[i + 1]?.start ?? 24) - s.start : 0), 0);
};

const isPond = (f: { tx: number; tz: number }) => Math.hypot(f.tx - POND_CENTRE.right, f.tz - POND_CENTRE.forward) < POND_RIM_M;

describe('real destinations (every pick)', () => {
  it('has sea that no low tide uncovers, a pond and standing trees', () => {
    const features = villageFeatures();
    for (const kind of ['sea', 'pond', 'wood'] as const) expect(features.filter((f) => f.kind === kind).length).toBeGreaterThan(3);
    for (const f of features) {
      if (f.kind === 'pond') { expect(isPond(f)).toBe(true); continue; }
      expect(fromVillageCentre(f.tx, f.tz)).toBeLessThanOrEqual(VILLAGE_RANGE_M);
      if (f.kind === 'sea') expect(groundElevationAt(villageNormal(f.tx, f.tz))).toBeLessThanOrEqual(TIDE_MIN_M);
      else expect(f.id).toMatch(/^wild-\d+-tree-/);
    }
  });

  it('puts whoever drinks, fishes or cuts wood within reach of the thing itself', () => {
    const sites = new Map(listWorkSites().map((s) => [s.id, s]));
    let checked = 0;
    for (const mode of ['light', 'base', 'game'] as const) for (const v of villagers) for (let h = 0; h < 72; h += 0.1) {
      const p = villagePlan(v, villagerSeconds(v.name, (first + 30) * 24 + h), SPEED, mode);
      if (!['drink', 'fish', 'gather'].includes(p.drive) || p.siteId === PUB_SITE_ID || !p.arrived) continue;
      const site = sites.get(p.siteId!)!;
      expect(site.kind).toBe(p.drive === 'gather' ? 'wood' : 'water');
      expect(Math.hypot(site.tx - p.tx, site.tz - p.tz)).toBeLessThan(1.5);
      if (p.sharks === null && p.drive !== 'gather') expect(site.id).toMatch(p.drive === 'drink' ? /^pond-/ : /^shore-/);
      checked += 1;
    }
    expect(checked).toBeGreaterThan(100);
  });

  it('sends everyone to the same places on Light as on Base, and leaves what the stand sells as it was', () => {
    const v = villagers[0];
    const t = villagerSeconds(v.name, 4000 * 24 + 9);
    expect(villagePlan(v, t, SPEED, 'base')).toEqual(villagePlan(v, t, SPEED, 'light'));
    localStorage.setItem('brain:builder-render-mode:v1', 'game');
    const light = villagerDay(v, 4000, 'light').some((s) => s.drive === 'drink');
    expect(light && gatheredOn(v, 4000, 24).some((g) => g.kind === 'water')).toBe(true);
    localStorage.clear();
  });
});

describe('evolving lives (Game)', () => {
  it('are the same however the days are asked for', () => {
    const v = villagers[2];
    const forward = [10, 11, 200, 201].map((d) => JSON.stringify([villagerDay(v, first + d, 'game'), lifeAt(v, first + d), keeperOn(first + d)]));
    _resetVillageScheduleForTest();
    const back = [201, 200, 11, 10].map((d) => JSON.stringify([villagerDay(v, first + d, 'game'), lifeAt(v, first + d), keeperOn(first + d)]));
    expect(back.reverse()).toEqual(forward);
  });

  it('carry on over midnight instead of starting afresh', () => {
    for (const v of villagers) {
      const end = lifeAt(v, first + 41)!;
      expect(villagerDay(v, first + 41, 'game')[0].needs).toEqual({ thirst: end.thirst, hunger: end.hunger, fatigue: end.fatigue });
    }
  });

  it('keep everybody fed, watered, rested and gardening, with room for play', () => {
    for (const v of villagers) for (const from of [first, first + 60, first + 600]) {
      let sleep = 0;
      let gardens = 0;
      for (let d = from; d < from + 20; d++) {
        const s = lifeAt(v, d)!;
        expect(s.health).toBeGreaterThan(0.5);
        expect(Math.max(s.thirst, s.hunger)).toBeLessThan(0.9);
        sleep += hoursOf(d, v, (x) => x.drive === 'rest');
        gardens += villagerDay(v, d, 'game').filter((x) => x.drive === 'grow').length;
      }
      expect(sleep / 20).toBeGreaterThan(6.5);
      expect(gardens).toBeGreaterThan(15);
    }
  });

  it('start with several at the bar in turn, and end with bartenders and night owls nobody appointed', () => {
    const early = new Set(Array.from({ length: 40 }, (_, i) => keeperOn(first + i)));
    expect(early.size).toBeGreaterThan(2);
    const later = first + 400;
    const drift = villagers.map((v) => lifeAt(v, later)!.drift);
    // No cap: hours past where they began, while others keep early mornings.
    expect(Math.max(...drift)).toBeGreaterThan(6);
    expect(Math.min(...drift)).toBeLessThan(1);
    const devoted = villagers.filter((v) => lifeAt(v, later)!.keeping > 0.5);
    expect(devoted.length).toBeGreaterThan(0);
    expect(devoted.length).toBeLessThan(4);
    expect(devoted.map((v) => v.name)).toContain(keeperOn(later));
  });

  it('let the bartender step away to eat, and come back', () => {
    let returns = 0;
    for (let d = first + 100; d < first + 160; d++) for (const v of villagers) {
      const segs = villagerDay(v, d, 'game');
      segs.forEach((s, i) => {
        const tends = (x?: typeof s) => x?.pub?.role.kind === 'bartender';
        if (['eat', 'drink'].includes(s.drive) && tends(segs[i - 1]) && tends(segs[i + 1])) returns += 1;
      });
    }
    expect(returns).toBeGreaterThan(0);
  });

  it('never give two founders one seat, or two the bar', () => {
    for (let d = first + 20; d < first + 40; d++) for (let h = 18; h < 30; h += 0.5) {
      const seconds = villagerSeconds('Aria', d * 24 + h);
      const places = villagers.map((v) => villagePlan(v, seconds, SPEED, 'game').pub).filter(Boolean).map((p) => JSON.stringify(p));
      expect(new Set(places).size).toBe(places.length);
      for (const phase of [0, 1, 2]) expect(pubCompany(phase, seconds).length).toBeLessThanOrEqual(4);
    }
  });

  it('walk without a jump, and into the bar only by its door', () => {
    const inside = (p: { r: number; f: number }) => Math.abs(p.r) < BAR_HALF_W_M && Math.abs(p.f) < BAR_HALF_D_M;
    let visits = 0;
    for (const v of villagers) for (const d of [first + 5, first + 300]) {
      let last: { r: number; f: number; up: number } | null = null;
      const from = villagerSeconds(v.name, d * 24 + 12);
      const to = villagerSeconds(v.name, d * 24 + 36);
      for (let s = from; s < to; s += 0.5) {
        const p = villagePlan(v, s, SPEED, 'game');
        const here = { r: p.tx - BAR_RIGHT_M, f: p.tz - BAR_FORWARD_M, up: p.up };
        if (last) {
          if (Math.hypot(here.r - last.r, here.f - last.f) > SPEED * 0.5 + 0.01) throw new Error(`${v.name} jumps on day ${d}, at ${s - from} s`);
          if (inside(here) !== inside(last)) {
            visits += 1;
            if (Math.abs(here.r) > 1.4 || Math.min(here.f, last.f) > -BAR_HALF_D_M + 0.01) throw new Error(`${v.name} goes through a wall on day ${d}`);
          }
          if (inside(here) && Math.min(here.up, last.up) > 3 && (here.r < 0) !== (last.r < 0)) expect(throughDoorway(last, here)).toBe(true);
        }
        last = here;
      }
    }
    expect(visits).toBeGreaterThan(10);
  });
});

describe('survival before play', () => {
  const v = villagers[0];
  const night: Night = { night: 100, seat: 0, filmSeat: 2, options: ['circle', 'counter', 'table'], keeps: false };
  const evening = (over: Partial<LifeState>, keeps = false) => {
    // From midnight on it is up and out, so the small hours show what it chooses.
    const start: LifeState = { ...newLife(v), fatigue: 0.2, sleepDebt: 0, thirst: 0.1, hunger: 0.1, drift: 6, doing: { drive: 'socialise' }, ...over };
    return liveDay(v, start, 101, [{ ...night, keeps }, { ...night, night: 101 }]);
  };

  it('goes out when well, and home when starving or exhausted, even off the bar', () => {
    expect(evening({}).segments[0].pub?.role.kind).toBe('party');
    expect(evening({}, true).segments[0].pub?.role.kind).toBe('bartender');
    for (const keeps of [false, true]) {
      expect(evening({ hunger: 0.9 }, keeps).segments[0].drive).toBe('eat');
      expect(evening({ thirst: 0.9 }, keeps).segments[0].drive).toBe('drink');
      expect(evening({ fatigue: 0.95 }, keeps).segments[0].drive).toBe('rest');
      expect(evening({ health: 0.2 }, keeps).segments[0].pub).toBeUndefined();
    }
  });

  it('goes for food when there is none at home', () => {
    expect(['fish', 'hunt']).toContain(evening({ hunger: 0.8, larder: 0 }).segments[0].drive);
  });

  it('loses health while its needs go unmet and gets it back when they are met', () => {
    const worn = evening({ health: 0.6, hunger: 0.95, thirst: 0.95, fatigue: 0.95, sleepDebt: 1 }).end.health;
    const well = evening({ health: 0.6 }).end.health;
    expect(worn).toBeLessThan(0.6);
    expect(well).toBeGreaterThan(0.6);
  });

  it('drifts later after a late night than after a night in bed', () => {
    const out = evening({ drift: 2 }).end.drift;
    const inBed = liveDay(v, { ...newLife(v), drift: 2 }, 101, [night, { ...night, night: 101 }]).end.drift;
    expect(out).toBeGreaterThan(inBed);
  });
});
