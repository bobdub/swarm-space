import { describe, expect, it } from 'vitest';
import { EARTH_RADIUS, type Vec3 } from '../earth';
import { EMBER_FOLK, folkSpot } from '../emberIsle/emberFolk';
import { emberHouseDecks } from '../emberIsle/emberHouses';
import { emberSeats, seatNear } from '../emberIsle/emberSeats';
import { emberSolidDeck } from '../emberIsle/emberSolids';
import { emberWaterDepthAt } from '../emberIsle/emberWater';

const metres = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) * EARTH_RADIUS;

describe("the living village of Ember's Brew", () => {
  it('sends its people on their rounds without a jump, through no wall, stall, fence or water', () => {
    const walls = [...emberHouseDecks(), emberSolidDeck()].filter((d) => d.confine);
    for (const f of EMBER_FOLK) {
      if (!('round' in f.place)) continue;
      const total = f.place.round.reduce((t, s) => t + (s.forS ?? 0) + (f.place as { legS: number }).legS, 0);
      let last = folkSpot(f, 0);
      expect(last.pace, f.npc.name).toBe(0);
      for (let t = 0.25; t <= total + 1; t += 0.25) {
        const spot = folkSpot(f, t);
        expect(metres(spot.normal, last.normal), `${f.npc.name} ${t}`).toBeLessThan(0.6);
        expect(spot.pace, f.npc.name).toBeLessThan(2.2);
        expect(emberWaterDepthAt(spot.normal), f.npc.name).toBe(0);
        for (const w of walls) expect(w.confine!(spot.normal, spot.elevation, 0.2), `${f.npc.name} ${t} ${w.id}`).toBeNull();
        last = spot;
      }
    }
  });

  it('keeps Hope and Magic side by side for good', () => {
    const [hope, magic] = ['Hope', 'Magic'].map((n) => EMBER_FOLK.find((f) => f.npc.name === n)!);
    for (const t of [0, 70, 1e6, 9.9e7]) expect(metres(folkSpot(hope, t).normal, folkSpot(magic, t).normal)).toBeLessThan(2);
  });

  it("has a seat for you in every house, none of them somebody else's", () => {
    const seats = emberSeats();
    expect(new Set(seats.map((s) => s.id.split(':')[0])).size).toBeGreaterThanOrEqual(6);
    for (const s of seats) {
      expect(seatNear(s.normal, s.floor), s.id).not.toBeNull();
      for (const f of EMBER_FOLK) if (f.act === 'sit') expect(metres(folkSpot(f, 0).normal, s.normal), `${s.id} ${f.npc.name}`).toBeGreaterThan(0.5);
    }
    expect(seatNear(seats[0].normal, seats[0].floor + 3)).toBeNull();
  });
});
