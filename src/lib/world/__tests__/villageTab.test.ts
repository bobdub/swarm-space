import { describe, expect, it, vi } from 'vitest';

const ledger = vi.hoisted(() => ({ pending: [] as unknown[], blocks: [] as unknown[] }));
vi.mock('@/lib/blockchain/chain', () => ({
  getSwarmChain: () => ({
    whenReady: async () => {},
    getPendingTransactions: () => ledger.pending,
    getChain: () => ledger.blocks,
    withdrawPending: () => false,
    hasTransaction: (id: string) => [...ledger.pending, ...ledger.blocks.flatMap((b) => (b as { transactions: unknown[] }).transactions)]
      .some((t) => (t as { id: string }).id === id),
  }),
}));

import { setBuilderRenderMode } from '@/lib/brain/builderRenderModeStore';
import { EARTH_EPOCH_MS } from '@/lib/brain/earth';
import { partyOn } from '@/lib/brain/npc/villagePub';
import { villageNoonSeconds } from '@/lib/brain/npc/villageSchedule';
import { GAME_DAY_SECONDS } from '@/lib/brain/earth';
import { CHEST_SPEND_SHARE, chestSlot, chestSpendId } from '@/lib/world/tradingStand/villageChest';
import { chestOrder, drinkInHand, eveningAt, servedLine, tendVillageTab, villageTabNow, _resetVillageTabForTest } from '@/lib/world/tradingStand/villageTab';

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

  it('stays open in Game for the night owls, on the slot of the evening it began', () => {
    for (let day = 4000; day < 4040; day++) {
      const first = eveningAt(atHour(day, 18.01), 'game')!;
      for (const hour of [22.5, 24.1, 27, 29.9]) {
        expect(eveningAt(atHour(day, hour), 'game')).toMatchObject({ day, slot: first.slot });
        expect(eveningAt(atHour(day, hour), 'game')!.hour).toBeCloseTo(hour, 3);
        // Every peer still takes a spend written this late.
        expect(chestSlot(EARTH_EPOCH_MS + atHour(day, hour) * 1000) - first.slot).toBeLessThanOrEqual(1);
        for (const mode of ['light', 'base'] as const) expect(eveningAt(atHour(day, hour), mode)).toBeNull();
      }
      expect(eveningAt(atHour(day, 30.1), 'game')).toBeNull();
      expect(eveningAt(atHour(day, 17.9), 'game')).toBeNull();
    }
  });

  it('keeps the glasses on the table past ten in Game, and clears them on the other picks', async () => {
    _resetVillageTabForTest();
    const at = atHour(4000, 19.5);
    const slot = eveningAt(at)!.slot;
    ledger.blocks = [{
      timestamp: new Date(EARTH_EPOCH_MS + at * 1000).toISOString(),
      transactions: [{ id: chestSpendId('bar', slot), timestamp: new Date(EARTH_EPOCH_MS + at * 1000).toISOString(), meta: { drink: 'honey-mead', qty: 2 } }],
    }];
    setBuilderRenderMode('game');
    await tendVillageTab(atHour(4000, 26));
    expect(villageTabNow().bar).toMatchObject({ drinkId: 'honey-mead', qty: 2 });
    setBuilderRenderMode('light');
    await tendVillageTab(atHour(4000, 26));
    expect(villageTabNow().bar).toBeUndefined();
    ledger.blocks = [];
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

  it('shows the order a block carries, not the one this device first saw', async () => {
    _resetVillageTabForTest();
    const seconds = atHour(4000, 18.5);
    const at = new Date(EARTH_EPOCH_MS + seconds * 1000).toISOString();
    const order = (drink: string, qty: number) => ({ id: chestSpendId('bar', eveningAt(seconds)!.slot), timestamp: at, meta: { drink, qty } });
    const lines: string[] = [];
    const hear = (e: Event) => lines.push((e as CustomEvent).detail.text);
    window.addEventListener('pub:chat-line', hear);
    ledger.pending = [order('spring-water', 2)];
    await tendVillageTab(seconds);
    expect(villageTabNow().bar).toMatchObject({ drinkId: 'spring-water', qty: 2 });
    // Another device's version of the same order is mined.
    ledger.pending = [];
    ledger.blocks = [{ timestamp: at, transactions: [order('honey-mead', 4)] }];
    await tendVillageTab(seconds + 1);
    expect(villageTabNow().bar).toMatchObject({ drinkId: 'honey-mead', qty: 4 });
    // Or it is refused after all.
    ledger.blocks = [];
    await tendVillageTab(seconds + 2);
    expect(villageTabNow().bar).toBeUndefined();
    window.removeEventListener('pub:chat-line', hear);
    expect(lines).toHaveLength(1);
  });
});
