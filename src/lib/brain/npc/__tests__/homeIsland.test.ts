import { describe, it, expect, vi } from 'vitest';

vi.mock('@/lib/time/networkClock', () => ({ networkNow: () => Date.now() }));

import { GAME_DAY_SECONDS } from '@/lib/brain/earth';
import { BAR_FORWARD_M, BAR_HALF_D_M, BAR_HALF_W_M, BAR_RIGHT_M } from '@/lib/brain/barSite';
import { TIDE_MIN_M } from '@/lib/brain/sea/seaSurface';
import { groundElevationAt } from '@/lib/brain/groundHeight';
import { isUnderRaven } from '@/lib/raven/ship/berth';
import { ISLAND_WEDGES, islandSpot, onHomeIsland, villageNormal } from '../homeIsland';
import { INITIAL_NPCS } from '../seedCommunity';
import { seedFromString } from '../personalitySeed';
import { isClear, stepToward, villageObstacles } from '../villagePaths';
import { villageNoonSeconds, villagePlan } from '../villageSchedule';
import { VILLAGE_CENTRE, onVillagePlot } from '../villageSite';

const SPEED = 4.8;
const inBar = (x: number, z: number) => Math.abs(x - BAR_RIGHT_M) < BAR_HALF_W_M && Math.abs(z - BAR_FORWARD_M) < BAR_HALF_D_M;

/** A spread of open spots all over the island. */
const spots = Array.from({ length: ISLAND_WEDGES * 6 }, (_, i) => islandSpot(i, ((i * 7) % 11) / 11, 0.5, 0.5)).filter(isClear);

describe('the home island', () => {
  it('takes in the village, the bar, where players arrive and every shore, and nothing over the sea', () => {
    for (const [x, z] of [[VILLAGE_CENTRE.tx, VILLAGE_CENTRE.tz], [BAR_RIGHT_M, BAR_FORWARD_M], [0, 0], [130, -40], [-130, 30], [0, 150], [30, -140]]) {
      expect(onHomeIsland(x, z)).toBe(true);
    }
    // Open water, the volcano's own island and the islet to the west.
    for (const [x, z] of [[250, 0], [0, 280], [-135, 515], [-640, -50]]) expect(onHomeIsland(x, z)).toBe(false);
  });

  it('is walked round in wedges that all have ground to stand on', () => {
    for (let w = 0; w < ISLAND_WEDGES; w++) {
      const p = islandSpot(w, 0.5, 0.5, 0.5);
      expect(onHomeIsland(p.tx, p.tz)).toBe(true);
      expect(isUnderRaven(villageNormal(p.tx, p.tz))).toBe(false);
    }
  });

  it('can be crossed from anywhere to anywhere on foot, round every building', () => {
    // The bar's circles stand out past its walls, so it is checked by the walls themselves.
    const solid = villageObstacles().filter((o) => !inBar(o.x, o.z));
    for (let i = 0; i < spots.length; i++) {
      const from = spots[i];
      const to = spots[(i * 5 + 17) % spots.length];
      let at = { ...from };
      let walked = 0;
      const straight = Math.hypot(to.tx - from.tx, to.tz - from.tz);
      while (Math.hypot(to.tx - at.tx, to.tz - at.tz) > 0.01) {
        const next = stepToward(at, to, 0.6);
        walked += Math.hypot(next.tx - at.tx, next.tz - at.tz);
        at = next;
        if (walked > straight * 1.7 + 40) throw new Error(`stuck near ${at.tx.toFixed(1)}, ${at.tz.toFixed(1)} on the way to ${to.tx}, ${to.tz}`);
        if (inBar(at.tx, at.tz)) throw new Error(`walked through the bar at ${at.tx.toFixed(1)}, ${at.tz.toFixed(1)}`);
        for (const o of solid) {
          if (Math.hypot(at.tx - o.x, at.tz - o.z) < o.r - 0.5) throw new Error(`walked through something at ${at.tx.toFixed(1)}, ${at.tz.toFixed(1)}`);
        }
      }
    }
  });
});

describe('strolls over the island', () => {
  it('take every villager all round it in a few weeks, always on dry land and in time for the next thing', () => {
    const noon = villageNoonSeconds();
    for (const spec of INITIAL_NPCS) {
      const v = { name: spec.name, seed: seedFromString(`npc:${spec.name}`) };
      const wedges = new Set<number>();
      let prev: { tx: number; tz: number } | null = null;
      for (let s = 0; s < 28 * GAME_DAY_SECONDS; s += 60) {
        const p = villagePlan(v, noon + 30 * GAME_DAY_SECONDS + s, SPEED);
        // Never late: a spot not reached in time would show as a jump.
        if (prev) expect(Math.hypot(p.tx - prev.tx, p.tz - prev.tz)).toBeLessThanOrEqual(SPEED * 60 + 1e-6);
        prev = p;
        // Dry land, but for the last steps to the low-water line where they fish.
        expect(groundElevationAt(villageNormal(p.tx, p.tz))).toBeGreaterThan(p.drive === 'explore' && p.arrived ? 0 : TIDE_MIN_M - 0.3);
        if (p.drive === 'explore' && p.arrived && !onVillagePlot(p.tx, p.tz)) {
          wedges.add(Math.floor((Math.atan2(p.tz, p.tx) / (Math.PI * 2) + 0.5) * 8) % 8);
        }
      }
      expect(wedges.size).toBe(8);
    }
  }, 60_000);
});
