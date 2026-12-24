import { describe, expect, it } from 'vitest';
import { GAME_DAY_SECONDS } from '@/lib/brain/earth';
import {
  BASE_SWIM_RANGE_M,
  DROWN_HEALTH_PER_S,
  HUNGER_DRAIN_PER_S,
  HUNGER_SECONDS,
  LIFE_MAX,
  MEAL_HUNGER,
  RAW_FOOD_POINTS,
  SHARK_BITE_DAMAGE,
  DRAGON_STRIKE_DAMAGE,
  STAMINA_RECOVER_S,
  STARVE_HEALTH_PER_S,
  applyDamage,
  eat,
  enduranceFor,
  freshLife,
  normalizeLife,
  rebirth,
  secondsUntilStarving,
  stepLife,
  swimMetresLeft,
  type LifeState,
} from '../lifeMetrics';

const walk = (dt: number) => ({ dt, swimming: false, swimMetres: 0 });

describe('life triad: hunger', () => {
  it('a full belly lasts three in-game days of presence (~37 029 s, ~0.027 pts/s)', () => {
    expect(HUNGER_SECONDS).toBeCloseTo(3 * GAME_DAY_SECONDS, 6);
    expect(HUNGER_SECONDS).toBeCloseTo(37_028.57, 1);
    expect(HUNGER_DRAIN_PER_S).toBeCloseTo(0.027, 3);
    expect(HUNGER_DRAIN_PER_S * 60).toBeCloseTo(1.62, 2);
    const { state } = stepLife(freshLife(), walk(HUNGER_SECONDS / 2));
    expect(state.hunger).toBeCloseTo(500, 6);
    expect(state.health).toBe(LIFE_MAX);
  });

  it('starvation erodes Health at 0.5 pts/s only for the seconds spent at empty', () => {
    const s: LifeState = { ...freshLife(), hunger: HUNGER_DRAIN_PER_S * 10 }; // 10 s of food left
    const { state, died } = stepLife(s, walk(30));
    expect(state.hunger).toBe(0);
    expect(state.health).toBeCloseTo(LIFE_MAX - STARVE_HEALTH_PER_S * 20, 6);
    expect(died).toBeNull();
  });

  it('starving to death makes a ghost with u = (0, 0, 0)', () => {
    const s: LifeState = { ...freshLife(), hunger: 0, health: 1 };
    const { state, died } = stepLife(s, walk(5));
    expect(died).toBe('starvation');
    expect(state).toMatchObject({ health: 0, hunger: 0, stamina: 0, ghost: true, deaths: 1 });
  });
});

describe('life triad: stamina', () => {
  it('drains 0.04 pts per metre in deep water and never on land', () => {
    expect(enduranceFor(0).drainPerM).toBeCloseTo(0.04, 9);
    const swim = stepLife(freshLife(), { dt: 1, swimming: true, swimMetres: 1000 }).state;
    expect(swim.stamina).toBeCloseTo(960, 6);
    expect(swim.swumM).toBe(1000);
    const land = stepLife({ ...freshLife(), stamina: 500 }, { dt: 1, swimming: false, swimMetres: 1000 }).state;
    expect(land.swumM).toBe(0);
    expect(land.stamina).toBeGreaterThan(500);
  });

  it('a full Stamina carries an untrained swimmer 25 km', () => {
    expect(swimMetresLeft(freshLife())).toBeCloseTo(BASE_SWIM_RANGE_M, 6);
    const { state } = stepLife(freshLife(), { dt: 1, swimming: true, swimMetres: BASE_SWIM_RANGE_M });
    expect(state.stamina).toBeCloseTo(0, 9);
  });

  it('refills from empty in STAMINA_RECOVER_S out of the water', () => {
    let s: LifeState = { ...freshLife(), stamina: 0 };
    for (let i = 0; i < STAMINA_RECOVER_S; i++) s = stepLife(s, walk(1)).state;
    expect(s.stamina).toBeCloseTo(LIFE_MAX, 6);
  });

  it('endurance widens the range with lifetime distance, at most doubling it', () => {
    expect(enduranceFor(24_999).rangeM).toBe(25_000);
    expect(enduranceFor(25_000).rangeM).toBe(30_000);
    expect(enduranceFor(100_000).rangeM).toBe(40_000);
    expect(enduranceFor(1e9).rangeM).toBe(50_000);
    expect(enduranceFor(1e9).drainPerM).toBeCloseTo(0.02, 9);
    expect(enduranceFor(1e9).nextKm).toBeNull();
  });

  it('exhaustion in deep water drowns slowly; treading water with nothing left drowns', () => {
    const tired: LifeState = { ...freshLife(), stamina: 0 };
    const { state } = stepLife(tired, { dt: 2, swimming: true, swimMetres: 0 });
    expect(state.health).toBeCloseTo(LIFE_MAX - DROWN_HEALTH_PER_S * 2, 6);
    const ok = stepLife(freshLife(), { dt: 2, swimming: true, swimMetres: 0 }).state;
    expect(ok.health).toBe(LIFE_MAX);
  });
});

describe('life triad: damage, ghost and rebirth', () => {
  it('a shark bite costs 200 and a dragon strike 350', () => {
    expect(applyDamage(freshLife(), SHARK_BITE_DAMAGE, 'shark').state.health).toBe(800);
    expect(applyDamage(freshLife(), DRAGON_STRIKE_DAMAGE, 'dragon').state.health).toBe(650);
    const dying = applyDamage({ ...freshLife(), health: 300 }, DRAGON_STRIKE_DAMAGE, 'dragon');
    expect(dying.died).toBe('dragon');
    expect(dying.state.ghost).toBe(true);
  });

  it('a ghost neither drifts nor takes damage', () => {
    const ghost = applyDamage({ ...freshLife(), health: 10 }, 50, 'shark').state;
    expect(stepLife(ghost, walk(1000)).state).toBe(ghost);
    expect(applyDamage(ghost, 500, 'dragon')).toEqual({ state: ghost, died: null });
  });

  it('a ghost is reborn by eating anything harvested', () => {
    const ghost = applyDamage({ ...freshLife(), health: 10 }, 50, 'shark').state;
    for (const food of ['food', 'honey', 'fish', 'egg', 'cooked_fish']) {
      const res = eat(ghost, food);
      expect(res.outcome).toBe('reborn');
      expect(res.state).toMatchObject({ health: LIFE_MAX, hunger: LIFE_MAX, stamina: LIFE_MAX, ghost: false });
    }
    expect(eat(ghost, 'stone').outcome).toBe('not-food');
  });

  it('raw food and cooked meals fill the Hunger and Health of a living player', () => {
    const hungry: LifeState = { ...freshLife(), hunger: 100 };
    expect(eat(hungry, 'stone').outcome).toBe('not-food');
    expect(eat(hungry, 'chicken').outcome).toBe('not-food');
    expect(eat({ ...hungry, health: 300 }, 'fish').state).toMatchObject({ hunger: 200, health: 400 });
    // Hurt on a full belly: food still heals.
    expect(eat({ ...freshLife(), health: 300 }, 'cooked_fish')).toMatchObject({ outcome: 'fed', state: { health: 700, hunger: LIFE_MAX } });
    for (const raw of Object.values(RAW_FOOD_POINTS)) expect(raw).toBeLessThan(MEAL_HUNGER.cooked_egg);
    expect(eat(hungry, 'cooked_egg').state.hunger).toBe(100 + MEAL_HUNGER.cooked_egg);
    expect(eat(hungry, 'cooked_shark').state.hunger).toBe(900);
    expect(eat({ ...freshLife(), hunger: 900 }, 'cooked_shark').state.hunger).toBe(LIFE_MAX);
    expect(eat(freshLife(), 'cooked_egg').outcome).toBe('full');
  });

  it('rebirth keeps lifetime swim distance and the death count', () => {
    const s = rebirth({ ...freshLife(), ghost: true, health: 0, hunger: 0, stamina: 0, swumM: 5000, deaths: 2 });
    expect(s).toMatchObject({ swumM: 5000, deaths: 2, ghost: false, health: LIFE_MAX });
  });

  it('countdown and storage repair', () => {
    expect(secondsUntilStarving(freshLife())).toBeCloseTo(HUNGER_SECONDS, 6);
    expect(normalizeLife(null)).toEqual(freshLife());
    expect(normalizeLife({ health: 5000, hunger: -3, stamina: 'x', swumM: -1 })).toMatchObject({ health: LIFE_MAX, hunger: 0, stamina: 0, swumM: 0 });
    expect(normalizeLife({ ghost: true, health: 900 })).toMatchObject({ ghost: true, health: 0, hunger: 0, stamina: 0 });
  });
});
