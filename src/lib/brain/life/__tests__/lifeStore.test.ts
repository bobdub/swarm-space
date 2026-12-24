import { beforeEach, describe, expect, it } from 'vitest';
import { _resetHarvestedForTest, getHarvested, recordHarvestForResource, recordHarvestInBag } from '@/lib/remix/harvestedInventory';
import { _resetPlayModeForTest } from '@/lib/world/playMode';
import { materialTotals } from '@/lib/world/materials';
import { LIFE_MAX, MEAL_HUNGER } from '../lifeMetrics';
import {
  MAX_TICK_S,
  _resetLifeForTest,
  bindLifeUser,
  damageLife,
  eatFromBag,
  flushLife,
  getLife,
  isGhost,
  onLifeDeath,
  onLifeRebirth,
  tickLife,
} from '../lifeStore';

beforeEach(() => {
  localStorage.clear();
  _resetLifeForTest();
  _resetHarvestedForTest();
  _resetPlayModeForTest({ online: true });
});

describe('lifeStore', () => {
  it('keeps each user\'s life in their own storage key', () => {
    bindLifeUser('alice');
    damageLife(300, 'shark');
    flushLife();
    bindLifeUser('bob');
    expect(getLife().health).toBe(LIFE_MAX);
    bindLifeUser('alice');
    expect(getLife().health).toBe(700);
    expect(JSON.parse(localStorage.getItem('brain-life-v1:alice')!).health).toBe(700);
  });

  it('caps one tick so a frozen tab does not starve the player', () => {
    bindLifeUser('alice');
    tickLife({ dt: 1e6, swimming: false, swimMetres: 0 });
    expect(LIFE_MAX - getLife().hunger).toBeCloseTo((LIFE_MAX / 37_028.571) * MAX_TICK_S, 4);
  });

  it('does nothing without a user', () => {
    tickLife({ dt: 1, swimming: false, swimMetres: 0 });
    expect(getLife().hunger).toBe(LIFE_MAX);
  });

  it('death fires once, then eating harvested fruit is a rebirth that spends one', () => {
    bindLifeUser('alice');
    const deaths: string[] = [];
    let reborn = 0;
    onLifeDeath((c) => deaths.push(c));
    onLifeRebirth(() => { reborn++; });
    damageLife(5000, 'dragon');
    damageLife(5000, 'dragon');
    expect(deaths).toEqual(['dragon']);
    expect(isGhost()).toBe(true);

    expect(eatFromBag('food')).toBe('none');
    recordHarvestForResource('food', 2);
    const before = materialTotals().food;
    expect(eatFromBag('food')).toBe('reborn');
    expect(materialTotals().food).toBe(before - 1);
    expect(reborn).toBe(1);
    expect(getLife()).toMatchObject({ health: LIFE_MAX, hunger: LIFE_MAX, stamina: LIFE_MAX, ghost: false });
  });

  it('food fills a living player, raw or cooked, and is not spent when there is nothing to fill', () => {
    bindLifeUser('alice');
    recordHarvestForResource('fish', 1);
    expect(eatFromBag('cooked_egg')).toBe('none');
    expect(eatFromBag('fish')).toBe('full');
    expect(getHarvested('good:fish')).toBe(1);
    for (let i = 0; i < 1000; i++) tickLife({ dt: MAX_TICK_S, swimming: false, swimMetres: 0 });
    damageLife(500, 'shark');
    expect(eatFromBag('fish')).toBe('fed');
    expect(getHarvested('good:fish')).toBe(0);
    expect(getLife().health).toBe(600);
    const hunger = getLife().hunger;
    // Cooked meals live under good: keys.
    recordHarvestInBag('', 'good:cooked_egg', 1);
    expect(eatFromBag('cooked_egg')).toBe('fed');
    expect(getLife().hunger).toBeCloseTo(Math.min(LIFE_MAX, hunger + MEAL_HUNGER.cooked_egg), 6);
    expect(getHarvested('good:cooked_egg')).toBe(0);
  });
});
