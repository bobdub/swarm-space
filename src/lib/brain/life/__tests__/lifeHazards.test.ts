import { beforeEach, describe, expect, it } from 'vitest';
import { EARTH_RADIUS, GAME_DAY_SECONDS, type Vec3 } from '@/lib/brain/earth';
import { DRAGON_GENESIS_S, dragonFlightAt, dragonHabitat, dragonLivesAt } from '@/lib/brain/dragons';
import { HUNGER_SECONDS } from '../lifeMetrics';
import { DRAGON_STRIKE_COOLDOWN_S, _resetLifeHazardsForTest, dragonLocalPosition, tryDragonStrike } from '../lifeHazards';

const T = DRAGON_GENESIS_S + 1000;

beforeEach(() => _resetLifeHazardsForTest());

describe('lifeHazards: polar dragons', () => {
  it('keeps the hunger clock on the Earth clock', () => {
    expect(HUNGER_SECONDS).toBeCloseTo(3 * GAME_DAY_SECONDS, 9);
  });

  it('a player inside a dragon is buffeted, once per cooldown', () => {
    const d = dragonLocalPosition(0, T)!;
    expect(d).not.toBeNull();
    expect(tryDragonStrike(d, T)).toEqual({ slot: 0, kind: 'buffet' });
    expect(tryDragonStrike(d, T + 1)?.slot).not.toBe(0);
    expect(tryDragonStrike(dragonLocalPosition(0, T + DRAGON_STRIKE_COOLDOWN_S + 1)!, T + DRAGON_STRIKE_COOLDOWN_S + 1)?.slot).toBe(0);
  });

  it('breathes on the ground straight below it', () => {
    let t = T;
    while (dragonFlightAt(dragonLivesAt(t)[1], t).resting) t += 60;
    const d = dragonLocalPosition(1, t)!;
    const r = Math.hypot(...d);
    const ground: Vec3 = [d[0] / r * EARTH_RADIUS, d[1] / r * EARTH_RADIUS, d[2] / r * EARTH_RADIUS];
    expect(tryDragonStrike(ground, t)).toEqual({ slot: 1, kind: 'breath' });
  });

  it('strikes nobody while it sleeps on the nest', () => {
    let t = T;
    while (!dragonFlightAt(dragonLivesAt(t)[0], t).resting) t += 1;
    expect(tryDragonStrike(dragonLocalPosition(0, t + 30)!, t + 30)).toBeNull();
  });

  it('leaves the village side of the world alone', () => {
    const h = dragonHabitat();
    const far: Vec3 = [-h[0] * EARTH_RADIUS, -h[1] * EARTH_RADIUS, -h[2] * EARTH_RADIUS];
    expect(tryDragonStrike(far, T)).toBeNull();
    // The roost's centre is between the dragons' circles.
    const roost: Vec3 = [h[0] * (EARTH_RADIUS + 8), h[1] * (EARTH_RADIUS + 8), h[2] * (EARTH_RADIUS + 8)];
    expect(tryDragonStrike(roost, T)).toBeNull();
  });
});
