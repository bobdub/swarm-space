import { describe, expect, it } from 'vitest';
import { EARTH_EPOCH_MS } from '@/lib/brain/earth';
import { partyOn } from '@/lib/brain/npc/villagePub';
import { villageNoonSeconds } from '@/lib/brain/npc/villageSchedule';
import { GAME_DAY_SECONDS } from '@/lib/brain/earth';
import { CHEST_SPEND_SHARE, chestSlot } from '@/lib/world/tradingStand/villageChest';
import { chestOrder, drinkInHand, eveningAt, servedLine } from '@/lib/world/tradingStand/villageTab';

const atHour = (day: number, hour: number) => villageNoonSeconds() + (day + hour / 24 - 0.5) * GAME_DAY_SECONDS;

describe('what the village chest pays for', () => {
  it('is one evening with one slot, still good at closing time', () => {
    for (let day = 4000; day < 4040; day++) {
      expect(eveningAt(atHour(day, 17.9))).toBeNull();
      const first = eveningAt(atHour(day, 18.01))!;
      const last = eveningAt(atHour(day, 21.9))!;
      expect(last).toMatchObject({ day, slot: first.slot });
      const age = chestSlot(EARTH_EPOCH_MS + atHour(day, 21.9) * 1000) - first.slot;
      expect(age === 0 || age === 1).toBe(true);
    }
    // No two evenings share a slot.
    expect(new Set(Array.from({ length: 200 }, (_, i) => eveningAt(atHour(4000 + i, 19))!.slot)).size).toBe(200);
  });

  it('buys nothing with an empty chest and never more than the rules let it', () => {
    for (const purpose of ['bar', 'drinks', 'arcade', 'gift'] as const) {
      expect(chestOrder(purpose, 0, 4000)).toBeNull();
      for (const held of [0.05, 0.1, 0.35, 1, 1.6, 5, 40, 1000]) for (let day = 4000; day < 4010; day++) {
        const order = chestOrder(purpose, held, day);
        if (order) expect(order.cost).toBeLessThanOrEqual(held * CHEST_SPEND_SHARE + 1e-6);
      }
    }
  });

  it('gets the four a round with one shelf of vegetables sold, and better drinks as the chest fills', () => {
    expect(chestOrder('drinks', 1.6, 4000)).toMatchObject({ qty: 4 });
    const drinks = (held: number) => new Set(Array.from({ length: 40 }, (_, i) => chestOrder('drinks', held, 4000 + i)!.drink!.id));
    expect(drinks(1.6).size).toBeLessThan(drinks(50).size);
    expect(chestOrder('gift', 5, 4000)).toBeNull();
    expect(chestOrder('gift', 40, 4000)!.cost).toBeCloseTo(4);
  });

  it('shows a glass only to those it paid for, until the round is over', () => {
    const bar = { qty: 2, drinkId: 'green-cat-ale', atMs: 0 };
    const drinks = { qty: 4, drinkId: 'honey-mead', atMs: 0 };
    expect(drinkInHand({}, 0, 0)).toBeNull();
    expect(drinkInHand({ bar }, 1, 0)?.id).toBe('green-cat-ale');
    expect(drinkInHand({ bar }, 2, 0)).toBeNull();
    expect(drinkInHand({ bar }, 0, 1)?.id).toBe('green-cat-ale');
    expect(drinkInHand({ bar, drinks }, 3, 1)?.id).toBe('honey-mead');
    expect(drinkInHand({ bar, drinks }, 0, 2)).toBeNull();
  });

  it('names who got the round in', () => {
    const line = servedLine('drinks', { qty: 4, drinkId: 'honey-mead', atMs: 0 }, 4000);
    expect(partyOn(4000).some((n) => line.includes(n))).toBe(true);
    expect(line).toContain('Hive Honey Mead');
  });
});
