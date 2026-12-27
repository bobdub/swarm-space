import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const donate = vi.hoisted(() => vi.fn(async (..._a: unknown[]) => {}));
const spend = vi.hoisted(() => ({ problem: null as string | null }));
const ledger = vi.hoisted(() => ({ added: [] as Array<Record<string, unknown>> }));
vi.mock('@/lib/auth', () => ({ getCurrentUser: () => ({ id: 'alice', username: 'alice' }) }));
vi.mock('@/lib/preview/guestAccess', () => ({ isGuestUser: () => false }));
vi.mock('@/lib/blockchain/creditWrapping', () => ({ donateToRewardPool: donate }));
vi.mock('@/lib/blockchain/token', () => ({ swarmSpendProblem: async () => spend.problem }));
vi.mock('@/lib/blockchain/chain', () => ({ getSwarmChain: () => ({}) }));
vi.mock('@/lib/blockchain/memberSignature', () => ({ recordEntry: async (_c: unknown, tx: Record<string, unknown>) => { ledger.added.push(tx); return tx; } }));

import { setBuilderRenderMode } from '@/lib/brain/builderRenderModeStore';
import { setEarthPoseTime } from '@/lib/brain/earth';
import { _resetRegistryForTest, listNpcs, register, update } from '@/lib/brain/npc/npcRegistry';
import { npcIdForName } from '@/lib/brain/npc/npcIdentity';
import { seedFromString } from '@/lib/brain/npc/personalitySeed';
import { INITIAL_NPCS } from '@/lib/brain/npc/seedCommunity';
import { keeperOn, villagePlan, villagerDay, villagerSeconds } from '@/lib/brain/npc/villageSchedule';
import { VILLAGE_CHEST_ADDRESS } from '@/lib/world/tradingStand/villageChest';
import { chestOrder } from '@/lib/world/tradingStand/villageTab';
import { _resetPlayModeForTest } from '@/lib/world/playMode';
import type { SwarmTransaction } from '@/lib/blockchain/types';
import { orderAtBar } from '../barOrders';
import { servingBartender, tipsEarned } from '../bartenderTip';

const order = () => orderAtBar({ drinkId: 'dragonfire-whisky', qty: 1, bodyIds: ['alice'], fromName: 'Alice' });

/** Puts tonight's bartender in the village as it is `later` hours after it starts serving. */
function serving(later: number): string {
  let day = 0;
  while (keeperOn(day) === null) day += 1;
  for (; ; day++) {
    const name = keeperOn(day)!;
    const seed = seedFromString(INITIAL_NPCS.find((n) => n.name === name)!.baseString);
    const shift = villagerDay({ name, seed }, day, 'game').find((s) => s.start >= 18 && s.pub?.role.kind === 'bartender');
    if (!shift) continue;
    const seconds = villagerSeconds(name, day * 24 + shift.start + later);
    setEarthPoseTime(seconds);
    const plan = villagePlan({ name, seed }, seconds, 4.8, 'game');
    register({
      id: npcIdForName(name), name, sex: 'female', seed, anchorPeerId: 'a', tx: plan.tx, tz: plan.tz, up: plan.up,
      atPub: plan.pub !== null, body: [], skills: {}, ageYears: 8, bornAt: '',
    });
    return name;
  }
}

describe('the bartender\'s tip', () => {
  beforeEach(() => {
    donate.mockClear();
    ledger.added = [];
    spend.problem = null;
    _resetPlayModeForTest({ online: true });
    _resetRegistryForTest();
    setBuilderRenderMode('game');
  });
  afterEach(() => { setBuilderRenderMode('light'); setEarthPoseTime(null); _resetRegistryForTest(); });

  it('is 2% of the menu price to whoever serves, the rest to the vault', async () => {
    const name = serving(0.24);
    expect(servingBartender()).toBe(name);
    expect(await order()).toMatchObject({ cost: 5, tip: { to: name, amount: 0.1 } });
    expect(donate.mock.calls[0].slice(0, 2)).toEqual(['alice', 4.9]);
    expect(ledger.added).toHaveLength(1);
    expect(ledger.added[0]).toMatchObject({ type: 'token_transfer', from: 'alice', to: VILLAGE_CHEST_ADDRESS, amount: 0.1, meta: { barTip: name } });
    const tx = ledger.added[0] as unknown as SwarmTransaction;
    // Mined and still pending is one tip.
    expect(tipsEarned({ getChain: () => [{ transactions: [tx] }] as never, getPendingTransactions: () => [tx] }).get(name)).toBe(0.1);
  });

  it('is nothing while the bartender is still on the way, or nobody is there', async () => {
    serving(0.001);
    expect(await order()).toMatchObject({ cost: 5, tip: null });
    _resetRegistryForTest();
    await order();
    expect(donate.mock.calls.map((c) => c[1])).toEqual([5, 5]);
    expect(ledger.added).toHaveLength(0);
  });

  it('is nothing while the villager itself lags behind its routine', async () => {
    const name = serving(0.24);
    const npc = listNpcs().find((n) => n.name === name)!;
    update({ ...npc, tx: npc.tx + 5 });
    expect(servingBartender()).toBeNull();
    expect(await order()).toMatchObject({ tip: null });
  });

  it('is nothing outside Game', async () => {
    serving(0.24);
    setBuilderRenderMode('base');
    expect(await order()).toMatchObject({ tip: null });
    expect(donate.mock.calls[0][1]).toBe(5);
  });

  it('charges nothing when drink and tip together are too much', async () => {
    serving(0.24);
    spend.problem = 'You can spend 4.95 SWARM right now.';
    await expect(order()).rejects.toThrow(/4.95/);
    expect(donate).not.toHaveBeenCalled();
    expect(ledger.added).toHaveLength(0);
  });

  it('gives the villagers 2% off instead, for as many as are there', () => {
    for (const purpose of ['bar', 'drinks', 'arcade'] as const) {
      const full = chestOrder(purpose, 40, 4000, { most: 2, off: 0 })!;
      const less = chestOrder(purpose, 40, 4000, { most: 2, off: 0.02 })!;
      expect(full.qty).toBe(2);
      expect(less.qty).toBe(2);
      expect(less.cost).toBeCloseTo(full.cost * 0.98, 6);
    }
    expect(chestOrder('gift', 40, 4000, { most: 0, off: 0.02 })!.cost).toBe(4);
  });
});
