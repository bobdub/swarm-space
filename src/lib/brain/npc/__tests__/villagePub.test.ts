import { describe, it, expect, vi } from 'vitest';

vi.mock('@/lib/time/networkClock', () => ({ networkNow: () => Date.now() }));

import { GAME_DAY_SECONDS } from '@/lib/brain/earth';
import { BAR_FORWARD_M, BAR_HALF_D_M, BAR_HALF_W_M, BAR_RIGHT_M } from '@/lib/brain/barSite';
import { buildBarFurniture, CARD_TABLE_R, COUNTER_DEPTH, COUNTER_FORWARD, COUNTER_LEN, STOOL_FORWARD, STOOL_R, TABLE_R } from '@/components/brain/BarFurniture';
import { ARCADE_SOLIDS, throughDoorway } from '@/lib/pub/pubArcade';
import { LOUNGE_FLOOR, STAIRS, stairHeight } from '@/lib/pub/pubLounge';
import { seedFromString } from '../personalitySeed';
import { INITIAL_NPCS } from '../seedCommunity';
import { villagePlan, villagerClock, villagerSeconds, type VillagePlan } from '../villageSchedule';
import { COUNTER, GAMING_TABLE, PARTY, PUB_CLOSES_H, PUB_SITE_ID, bartenderOn, partyOn, pubPhase, pubRole, pubSpot } from '../villagePub';

const DAY = 4000; // long after every founder's home was finished
const SPEED = 4.8;
const villagers = INITIAL_NPCS.map((n) => ({ name: n.name, seed: seedFromString(n.baseString) }));
const inSite = (p: { tx: number; tz: number }) => ({ r: p.tx - BAR_RIGHT_M, f: p.tz - BAR_FORWARD_M });
const clear = 0.2;

/** The villager's evening of `day` and its walk home, every `step` seconds. */
function* evening(v: (typeof villagers)[number], day: number, step = 0.25): Generator<VillagePlan & { hour: number; r: number; f: number }> {
  const to = villagerSeconds(v.name, day * 24 + 22.5);
  for (let s = villagerSeconds(v.name, day * 24 + 17.5); s < to; s += step) {
    const p = villagePlan(v, s, SPEED);
    yield { ...p, ...inSite(p), hour: villagerClock(v.name, s).hour };
  }
}

describe('who goes to the pub', () => {
  it('has every founder take one turn in eight behind the bar', () => {
    const turns = Array.from({ length: 8 }, (_, i) => bartenderOn(DAY + i));
    expect(new Set(turns).size).toBe(8);
    expect(bartenderOn(DAY + 8)).toBe(turns[0]);
    for (let d = DAY; d < DAY + 8; d++) {
      const party = partyOn(d);
      expect(new Set([bartenderOn(d), ...party]).size).toBe(PARTY + 1);
      expect(villagers.filter((v) => pubRole(v.name, d) === null)).toHaveLength(3);
    }
  });

  it('lets village-born villagers come too, but never leaves the bar to one', () => {
    const roles = Array.from({ length: 40 }, (_, i) => pubRole('AB-abc', DAY + i));
    expect(roles.filter((r) => r?.kind === 'patron')).toHaveLength(20);
    expect(roles.some((r) => r && r.kind !== 'patron')).toBe(false);
  });
});

describe('the evening', () => {
  it('knows the furniture where it is built', () => {
    expect(COUNTER).toEqual({ length: COUNTER_LEN, forward: COUNTER_FORWARD, stoolForward: STOOL_FORWARD });
    const table = buildBarFurniture('t', 'a').find((i) => i.kind === 'card-table')!;
    expect(GAMING_TABLE).toMatchObject({ r: table.rightOffset, f: table.forwardOffset });
  });

  it('keeps the bartender at the counter while the party has a drink, a round and a game', () => {
    for (let day = DAY; day < DAY + 8; day++) {
      const served = [0, 0, 0];
      const all = villagers.filter((v) => pubRole(v.name, day));
      for (const v of all) {
        const role = pubRole(v.name, day)!;
        let seated = 0;
        let steps = 0;
        for (const p of evening(v, day, 5)) {
          if (p.hour < 18.25 || p.hour > PUB_CLOSES_H - 0.25) continue;
          steps += 1;
          if (p.siteId !== PUB_SITE_ID || !p.arrived) continue;
          seated += 1;
          const s = pubSpot(role, pubPhase(p.hour));
          expect(Math.hypot(p.tx - s.tx, p.tz - s.tz) + Math.abs(p.up - s.up)).toBeLessThan(1e-9);
          if (role.kind === 'party') served[pubPhase(p.hour)] += 1;
        }
        expect(seated / steps, `${v.name} on ${day}`).toBeGreaterThan(0.75);
      }
      for (const n of served) expect(n).toBeGreaterThan(0);
    }
  });

  it('has all four at the gaming table together for some minutes', () => {
    for (let day = DAY; day < DAY + 8; day++) {
      const party = villagers.filter((v) => pubRole(v.name, day)?.kind === 'party');
      const from = villagerSeconds(party[0].name, day * 24 + 18);
      let together = 0;
      for (let s = from; s < from + GAME_DAY_SECONDS / 8; s += 5) {
        const at = party.map((v) => villagePlan(v, s, SPEED));
        if (at.every((p) => p.siteId === PUB_SITE_ID && p.arrived && Math.hypot(inSite(p).r - GAMING_TABLE.r, inSite(p).f - GAMING_TABLE.f) < 1.7)) together += 5;
      }
      expect(together).toBeGreaterThan(180);
    }
  });

  it('comes and goes through the door, never through a wall, a table or a machine', () => {
    const furniture = buildBarFurniture('t', 'a');
    const born = Array.from({ length: 24 }, (_, i) => ({ name: `AB-c${i.toString(36)}z`, seed: seedFromString(`npc:born-${i}`) }));
    const seen = new Set<string>();
    for (const [v, days] of [...villagers.map((x) => [x, 8] as const), ...born.map((x) => [x, 1] as const)]) {
      for (let day = DAY; day < DAY + days; day++) {
        const role = pubRole(v.name, day);
        if (!role) continue;
        const key = role.kind === 'patron' ? `patron${role.seat}` : '';
        if (key && seen.has(key)) continue;
        seen.add(key);
        let last: { r: number; f: number; up: number } | null = null;
        for (const p of evening(v, day)) {
          const here = { r: p.r, f: p.f, up: p.up };
          const check = (ok: boolean, what: string) => { if (!ok) throw new Error(`${what}: ${v.name} day ${day} at ${p.r.toFixed(2)}, ${p.f.toFixed(2)}, up ${p.up.toFixed(2)}`); };
          const inside = Math.abs(p.r) < BAR_HALF_W_M && Math.abs(p.f) < BAR_HALF_D_M;
          if (last) {
            const wasInside = Math.abs(last.r) < BAR_HALF_W_M && Math.abs(last.f) < BAR_HALF_D_M;
            if (inside !== wasInside) {
              check(Math.abs(p.r) < 1.4 - clear, 'through the side of the door');
              check(Math.min(p.f, last.f) < -BAR_HALF_D_M + 0.01, 'not through the front');
            }
            // Never a jump.
            check(Math.hypot(p.r - last.r, p.f - last.f) < SPEED * 0.25 + 0.01, 'a jump');
            if (p.up > LOUNGE_FLOOR - 0.1 && Math.sign(last.r) !== Math.sign(p.r)) check(throughDoorway(last, p), 'through the arcade wall');
          }
          last = here;
          if (!inside) { check(p.up === 0, 'in the air'); continue; }
          if (p.up >= LOUNGE_FLOOR - 0.01) {
            for (const b of ARCADE_SOLIDS) check(!(p.r > b.r0 && p.r < b.r1 && p.f > b.f0 && p.f < b.f1), 'in a machine');
          } else if (p.r > STAIRS.west && p.r < STAIRS.east && p.f < STAIRS.north) {
            check(Math.abs(p.up - stairHeight(p.r)!) < 0.25, 'off the stairs');
          } else {
            // On the ground floor: not in the counter, a table or (unless sitting on it) a stool.
            check(p.up < 1, 'in the air');
            check(!(Math.abs(p.r) < COUNTER_LEN / 2 + clear && Math.abs(p.f - COUNTER_FORWARD) < COUNTER_DEPTH / 2 + clear), 'in the counter');
            for (const i of furniture) {
              const d = Math.hypot(p.r - i.rightOffset, p.f - i.forwardOffset);
              if (i.kind === 'card-table') check(d > CARD_TABLE_R, 'in the gaming table');
              if (i.kind === 'bar-table') check(d > TABLE_R, 'in the pub table');
              if (i.kind === 'bar-stool' && p.up === 0) check(d > STOOL_R, 'through a stool');
            }
          }
        }
      }
    }
    expect(seen.size).toBeGreaterThan(5);
  });

  it('is in bed after it', () => {
    for (const v of villagers) for (let day = DAY; day < DAY + 8; day++) {
      const p = villagePlan(v, villagerSeconds(v.name, day * 24 + 22.5), SPEED);
      // Two who stayed away from the pub are on the beach (`nightFishing.test.ts`).
      if (p.sharks !== null) expect(pubRole(v.name, day)).toBeNull();
      else expect(p).toMatchObject({ drive: 'rest', arrived: true, up: 0 });
    }
  });
});
