import { describe, expect, it } from 'vitest';
import { EARTH_EPOCH_MS, EARTH_RADIUS, GAME_DAY_SECONDS, type Vec3 } from '../earth';
import { EMBER_FOLK, roundSeconds, type EmberFolk } from '../emberIsle/emberFolk';
import { emberHouseDecks } from '../emberIsle/emberHouses';
import { EMBER_FIRST_BIRTH_MS, emberChildrenAt, emberPeopleAt, folkActivity, folkDay, folkSpot } from '../emberIsle/emberLife';
import { emberSeats, isSeatTaken, seatNear } from '../emberIsle/emberSeats';
import { emberSolidDeck } from '../emberIsle/emberSolids';
import { EMBER_BRIDGES, bridgeRiseAt } from '../emberIsle/emberIslePlan';
import { emberWaterDepthAt } from '../emberIsle/emberWater';

const metres = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) * EARTH_RADIUS;

describe("the living village of Ember's Brew", () => {
  const T = (Date.UTC(2027, 1, 2) - EARTH_EPOCH_MS) / 1000;
  const people = emberPeopleAt(T);
  /** The island day `T` falls in, for one of them: when it begins, and what is done in it. */
  const dayOf = (f: EmberFolk) => folkDay(f, Math.floor(T / GAME_DAY_SECONDS));

  it('has everybody sleep at night, eat, and be about its own work or place by day', () => {
    for (const f of people) {
      const day = dayOf(f), done = new Set(day.map((s) => s.drive));
      expect(done.has('eat'), f.npc.name).toBe(true);
      expect(day.some((s) => s.where === 'place'), f.npc.name).toBe(true);
      expect(day[0].where, f.npc.name).toBe('bed');
      expect(day[day.length - 1].where, f.npc.name).toBe('bed');
      expect(folkSpot(f, day[0].from + 600).act, f.npc.name).toBe('sleep');
      expect(folkActivity(f, day[0].from + 600).doing).toBe('asleep');
    }
  });

  it('gives each a bed of its own', () => {
    const night = Math.max(...people.map((f) => dayOf(f)[0].from)) + 900;
    const beds = people.map((f) => folkSpot(f, night));
    beds.forEach((a, i) => beds.forEach((b, j) => {
      if (i < j) expect(metres(a.normal, b.normal) + Math.abs(a.elevation - b.elevation), `${people[i].npc.name} ${people[j].npc.name}`).toBeGreaterThan(0.6);
    }));
  });

  it('walks between them by door and road, without a jump, through no wall, stall, fence or water', () => {
    const walls = [...emberHouseDecks(), emberSolidDeck()].filter((d) => d.confine);
    const dry = (n: Vec3) => emberWaterDepthAt(n) === 0 || EMBER_BRIDGES.some((b) => bridgeRiseAt(b, n) !== null);
    for (const f of people) {
      const from = dayOf(f)[0].from;
      let last = folkSpot(f, from), afoot = 0, blocked = 0;
      for (let t = from + 1; t < from + GAME_DAY_SECONDS + 60; t++) {
        const spot = folkSpot(f, t);
        expect(metres(spot.normal, last.normal), `${f.npc.name} ${t - from}`).toBeLessThan(2.4);
        last = spot;
        if (!spot.pace || ++afoot % 5) continue;
        expect(dry(spot.normal), f.npc.name).toBe(true);
        if (walls.some((w) => w.confine!(spot.normal, spot.elevation, 0.12))) blocked++;
      }
      // Only the last step onto a bed or up to a chair.
      expect(blocked, f.npc.name).toBeLessThanOrEqual(3);
    }
  });

  it('keeps Hope and Magic, and Poe and Rose, together at all hours', () => {
    for (const pair of [['Hope', 'Magic'], ['Poe', 'Rose']]) {
      const [a, b] = pair.map((n) => EMBER_FOLK.find((f) => f.npc.name === n)!);
      const at = (t: number) => metres(folkSpot(a, t).normal, folkSpot(b, t).normal);
      for (let t = T; t < T + GAME_DAY_SECONDS; t += 45) expect(at(t), `${pair} ${t - T}`).toBeLessThan(6);
    }
  });

  it("has a seat for you in every house, never one somebody else is on", () => {
    const seats = emberSeats();
    expect(new Set(seats.map((s) => s.id.split(':')[0])).size).toBeGreaterThanOrEqual(6);
    for (const s of seats) {
      const near = seatNear(s.normal, s.floor, T);
      if (near) expect(isSeatTaken(near, T), s.id).toBe(false);
      if (!isSeatTaken(s, T)) expect(near?.id).toBe(s.id);
    }
    expect(seats.filter((s) => !isSeatTaken(s, T)).length).toBeGreaterThan(10);
    expect(seatNear(seats[0].normal, seats[0].floor + 3, T)).toBeNull();
  });

  it('has a child born every four days, who grows up, and is gone after two weeks or so', () => {
    expect(emberChildrenAt(EMBER_FIRST_BIRTH_MS - 1)).toEqual([]);
    const [first] = emberChildrenAt(EMBER_FIRST_BIRTH_MS);
    expect([...first.parents].sort()).toEqual(['Poe', 'Rose']);
    const days = (first.diesMs - first.bornMs) / 86_400_000;
    expect(days).toBeGreaterThanOrEqual(14);
    expect(days).toBeLessThanOrEqual(17);
    const size = (ms: number) => emberPeopleAt((ms - EARTH_EPOCH_MS) / 1000).find((f) => f.npc.name === first.name)?.size;
    expect(size(first.bornMs + 1000)!).toBeLessThan(size(first.bornMs + 8 * 86_400_000)!);
    expect(size(first.diesMs)).toBeUndefined();
    const childless = ['Jill', 'Hope', 'Magic', 'The Troll', 'The Traveler', 'Dot', 'Bell', 'The Boy'];
    for (let d = 0; d < 365; d += 3) {
      const now = emberChildrenAt(EMBER_FIRST_BIRTH_MS + d * 86_400_000);
      expect(now.length).toBeLessThanOrEqual(6);
      expect(new Set(now.map((c) => c.bed)).size).toBe(now.length);
      for (const c of now) for (const p of c.parents) expect(childless).not.toContain(p);
    }
  });

  it('has the grown work where they do for everybody, whoever saw them play as children', () => {
    const [child] = emberChildrenAt(EMBER_FIRST_BIRTH_MS);
    const at = (ms: number) => emberPeopleAt((ms - EARTH_EPOCH_MS) / 1000).find((f) => f.npc.name === child.name)!;
    const little = at(child.bornMs + 86_400_000), played = roundSeconds(little);
    const grown = at(child.diesMs - 86_400_000), t = (child.diesMs - 86_400_000 - EARTH_EPOCH_MS) / 1000;
    folkSpot(little, t);
    expect(roundSeconds(grown)).not.toBe(played);
    // One who never saw the child.
    const fresh = structuredClone(grown);
    fresh.npc.id += '-fresh';
    expect(roundSeconds(grown)).toBe(roundSeconds(fresh));
    for (let s = 0; s < GAME_DAY_SECONDS; s += 60) expect(folkSpot(grown, t + s)).toEqual(folkSpot(fresh, t + s));
  });

  it('never loses anybody of the story', () => {
    for (const year of [2027, 2040]) {
      expect(emberPeopleAt((Date.UTC(year, 5, 1) - EARTH_EPOCH_MS) / 1000).slice(0, EMBER_FOLK.length)).toEqual(EMBER_FOLK);
    }
  });
});
