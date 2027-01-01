import { describe, it, expect } from 'vitest';
import {
  GAME_DAY_SECONDS,
  SHARED_VILLAGE_ISLAND_ANCHOR,
  getEarthLocalSiteFrame,
  getEarthPoseAt,
  getSunDirection,
  quatRotate,
} from '@/lib/brain/earth';
import { buildSteps, homeSpot, villageNoonSeconds, villagePlan, villageSolarHour, villagerClock, workDrives } from '../villageSchedule';
import { homeFinished, hutPlacement } from '../villageHomes';
import { HUT_R } from '../villageHomeShape';
import { VILLAGE_CENTRE, VILLAGE_HALF_M, VILLAGE_RANGE_M, fromVillageCentre, onVillagePlot } from '../villageSite';
import { DAWN_H, NIGHT_REST_H } from '../villageNeeds';
import { VILLAGE_FOUNDED_MS } from '../villageArrival';
import { npcIdForName } from '../npcIdentity';
import { seedFromString } from '../personalitySeed';
import { INITIAL_NPCS } from '../seedCommunity';
import { register, _resetRegistryForTest } from '../npcRegistry';
import type { Npc } from '../npcTypes';

const SPEED = 4.8;
const villager = (name: string) => ({ name, seed: seedFromString(`npc:${name}`) });

function elevation(seconds: number): number {
  const pose = getEarthPoseAt(seconds);
  const n = quatRotate(pose.spinQuat, getEarthLocalSiteFrame(SHARED_VILLAGE_ISLAND_ANCHOR).normal);
  const s = getSunDirection(pose);
  return n[0] * s[0] + n[1] * s[1] + n[2] * s[2];
}

/** Epoch seconds of solar `hour` on solar day `day`. */
const at = (day: number, hour: number) => villageNoonSeconds() + (day + (hour - 12) / 24) * GAME_DAY_SECONDS;

describe('village solar time', () => {
  it('puts noon at the highest sun and midnight at the lowest, months later too', () => {
    for (const day of [0, 40, 300]) {
      const noon = elevation(at(day, 12));
      for (const h of [6, 9, 15, 18]) expect(noon).toBeGreaterThan(elevation(at(day, h)));
      const midnight = elevation(at(day, 0));
      for (const h of [3, 9, 15, 21]) expect(midnight).toBeLessThan(elevation(at(day, h)));
    }
  });

  it('has the sun rising in the morning and setting in the evening', () => {
    expect(elevation(at(5, 9) + 60)).toBeGreaterThan(elevation(at(5, 9)));
    expect(elevation(at(5, 15) + 60)).toBeLessThan(elevation(at(5, 15)));
  });

  it('reads the hour back from epoch seconds', () => {
    expect(villageSolarHour(at(12, 7.25))).toBeCloseTo(7.25, 6);
  });
});

describe('villagePlan', () => {
  it('is the same answer for the same villager and instant', () => {
    const t = at(3, 8.3);
    expect(villagePlan(villager('Aria'), t, SPEED)).toEqual(villagePlan(villager('Aria'), t, SPEED));
  });

  it('keeps everyone at home asleep at night and in the circle at twilight', () => {
    for (const spec of INITIAL_NPCS) {
      const v = villager(spec.name);
      const night = villagePlan(v, at(9, 2), SPEED);
      expect(night.drive).toBe('rest');
      expect(night.arrived).toBe(true);
      expect({ tx: night.tx, tz: night.tz }).toEqual(homeSpot(spec.name));
      const dusk = villagePlan(v, at(9, 20), SPEED);
      expect(dusk.drive).toBe('socialise');
      expect(fromVillageCentre(dusk.tx, dusk.tz)).toBeCloseTo(3.5, 6);
    }
  });

  it('walks continuously: never faster than its speed, through a whole day', () => {
    const v = villager('Bren');
    let prev = villagePlan(v, at(4, 0), SPEED);
    let moved = 0;
    for (let s = 1; s <= GAME_DAY_SECONDS; s += 1) {
      const p = villagePlan(v, at(4, 0) + s, SPEED);
      const step = Math.hypot(p.tx - prev.tx, p.tz - prev.tz);
      expect(step).toBeLessThanOrEqual(SPEED + 1e-6);
      moved += step;
      prev = p;
    }
    expect(moved).toBeGreaterThan(50);
  });

  it('drinks at the pond and works at real resource sites by day', () => {
    const v = villager('Cleo');
    const [w1, w2] = workDrives(v.seed);
    let drank = false;
    let worked = false;
    for (let h = 5; h < 18; h += 0.25) {
      const p = villagePlan(v, at(6, h), SPEED);
      if (p.drive === 'drink') { expect(p.siteId).toMatch(/^pond-/); drank = true; }
      if (p.drive === w1 || p.drive === w2) worked = true;
    }
    expect(drank).toBe(true);
    expect(worked).toBe(true);
  });

  it('strolls every part of the village over a few weeks, and works near it, but for a drink at the pond and a hunt', () => {
    const cells = 4;
    for (const spec of INITIAL_NPCS) {
      const v = villager(spec.name);
      const seen = new Set<string>();
      // Daylight only, when strolls and work are done, about once a minute:
      // each stop of a stroll lasts two, most of it standing there.
      for (let day = 30; day < 70; day++) for (let h = 5; h < 19; h += 0.12) {
        const p = villagePlan(v, at(day, h), SPEED);
        if (!p.arrived) continue;
        if (p.drive === 'drink' || p.drive === 'hunt') continue;
        if (p.drive !== 'explore') { expect(fromVillageCentre(p.tx, p.tz)).toBeLessThan(VILLAGE_RANGE_M + 10); continue; }
        // Every other stroll is out over the island (`homeIsland.test.ts`).
        if (!onVillagePlot(p.tx, p.tz)) continue;
        const cell = (d: number) => Math.floor(((d + VILLAGE_HALF_M) / (VILLAGE_HALF_M * 2)) * cells);
        seen.add(`${cell(p.tx - VILLAGE_CENTRE.tx)}:${cell(p.tz - VILLAGE_CENTRE.tz)}`);
      }
      expect(seen.size).toBe(cells * cells);
    }
  });

  it('always gives a villager one food-bringing work', () => {
    for (const spec of INITIAL_NPCS) {
      const [a, b] = workDrives(seedFromString(spec.baseString));
      expect(a).not.toBe(b);
      expect(['hunt', 'fish'].includes(a) || ['hunt', 'fish'].includes(b)).toBe(true);
    }
  });

  it('spreads the village out instead of moving in lockstep', () => {
    const spots = new Set(INITIAL_NPCS.map((s) => {
      const p = villagePlan(villager(s.name), at(2, 13), SPEED);
      return `${p.tx.toFixed(2)},${p.tz.toFixed(2)}`;
    }));
    expect(spots.size).toBeGreaterThan(4);
  });
});

describe('npc identity', () => {
  it('gives each starter a stable, distinct id', () => {
    const ids = INITIAL_NPCS.map((s) => npcIdForName(s.name));
    expect(new Set(ids).size).toBe(ids.length);
    expect(npcIdForName('Aria')).toBe(npcIdForName('Aria'));
  });

  it('refuses a second villager with a taken id instead of replacing the first', () => {
    _resetRegistryForTest();
    const make = (seedString: string): Npc => ({
      id: npcIdForName('Aria'), name: 'Aria', sex: 'female', seed: seedFromString(seedString),
      anchorPeerId: 'a', tx: 0, tz: 0, body: [], skills: {}, ageYears: 0, bornAt: '',
    });
    expect(register(make('one')).ok).toBe(true);
    expect(register(make('two'))).toEqual({ ok: false, reason: 'duplicate-id' });
    _resetRegistryForTest();
  });
});

describe('everyone is home before they sleep', () => {
  /** Epoch seconds at which `name`'s own clock reads `hours` since its day 0. */
  const atOwn = (name: string, hours: number) => {
    const t0 = villageNoonSeconds();
    const c = villagerClock(name, t0);
    return t0 + ((hours - (c.day * 24 + c.hour)) / 24) * GAME_DAY_SECONDS;
  };
  const isHome = (v: ReturnType<typeof villager>, t: number) => {
    // Inside its own finished walls: in bed, at the table or crossing the floor between them.
    const p = villagePlan(v, t, SPEED);
    const hut = hutPlacement(v.name);
    return Math.hypot(p.tx - hut.tx, p.tz - hut.tz) < HUT_R && homeFinished(v.name, t);
  };
  // Children born at every hour of the solar day (it turns seven times a real day).
  const bornSlot = Math.floor(VILLAGE_FOUNDED_MS / 3_600_000) + 60;
  const children = Array.from({ length: 24 }, (_, i) => `${'ABCDE'[i % 5]}${'ABC'[i % 3]}-${(bornSlot + i).toString(36)}`);

  it('has every villager indoors from full dark to dawn', () => {
    for (const name of [...INITIAL_NPCS.map((s) => s.name), ...children]) {
      const v = villager(name);
      const steps = buildSteps(name);
      const first = Math.ceil(steps[steps.length - 1].to / 24);
      for (let day = first; day < first + 14; day++) {
        for (let h = NIGHT_REST_H; h < 24 + DAWN_H; h += 0.05) {
          if (!isHome(v, atOwn(name, day * 24 + h))) throw new Error(`${name} is out at ${(h % 24).toFixed(2)} on day ${day}`);
        }
      }
    }
  });

  it('never rests a newborn outside: it builds until it has a home to sleep in', () => {
    for (const name of children) {
      const v = villager(name);
      const steps = buildSteps(name);
      const end = steps[steps.length - 1].to;
      const walk = 0.25; // time to get in through the door
      const seen = new Set<string>();
      let prev: { tx: number; tz: number } | null = null;
      const dt = (0.01 / 24) * GAME_DAY_SECONDS;
      // The birth hour is the earliest a child can exist, so start there.
      for (let h = steps[0].from + 0.005; h < steps[0].from + 30; h += 0.01) {
        const t = atOwn(name, h);
        const p = villagePlan(v, t, SPEED);
        if (h < end) { expect(['craft', 'build']).toContain(p.drive); if (p.siteId) seen.add(p.siteId); }
        else if (p.drive === 'rest' && p.arrived) expect(homeFinished(name, t)).toBe(true);
        const hour = villagerClock(name, t).hour;
        if (h > end + walk && (hour >= NIGHT_REST_H || hour < DAWN_H)) expect(isHome(v, t)).toBe(true);
        // Shifts that run over midnight must not make it jump.
        if (prev) expect(Math.hypot(p.tx - prev.tx, p.tz - prev.tz)).toBeLessThan(SPEED * dt + 1e-6);
        prev = p;
      }
      expect([...seen]).toEqual(['station:stonecutter', 'station:brickworks', 'station:thatcher']);
    }
  }, 30_000); // thousands of plans per child: about 5 s on a busy machine
});
