import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ledger: { id: string; to: string; amount: number }[] = [];
vi.mock('@/lib/blockchain/wallets/walletLink', () => ({ _allTransactionsForExternalLedger: () => ledger }));
vi.mock('@/lib/blockchain/wallets/creatorTokenTips', () => ({ creatorTipMove: (tx: object) => tx }));

import type * as Balance from '@/lib/blockchain/profileTokenBalance';
import type * as Tokens from '../tokenAccount';

// Each device is its own database and its own copy of the modules that opened it.
interface Device { balance: typeof Balance; tokens: typeof Tokens }
const device = async (): Promise<Device> => {
  vi.resetModules();
  vi.stubGlobal('indexedDB', new IDBFactory());
  const balance = await import('@/lib/blockchain/profileTokenBalance');
  const tokens = await import('../tokenAccount');
  await balance.getUserProfileTokenHoldings('bob');
  return { balance, tokens };
};
let a: Device;
let b: Device;
beforeEach(async () => { ledger.length = 0; a = await device(); b = await device(); });
afterEach(() => vi.unstubAllGlobals());

const add = (d: Device, amount: number) => d.balance.addProfileTokens({ userId: 'bob', tokenId: 't', ticker: 'BOB', creatorUserId: 'bob', amount });
const held = async (d: Device) => (await d.balance.getProfileTokenHolding('bob', 't'))?.amount;
const carry = async (from: Device, to: Device) => {
  for (const [id, holding] of await from.tokens.sharedHoldings('bob')) if (holding) await to.tokens.acceptSharedHolding('bob', id, structuredClone(holding));
};
const both = async () => { await carry(a, b); await carry(b, a); await carry(a, b); return [await held(a), await held(b)]; };

describe('one creator-token holding on two devices', () => {
  it('adds up what each bought and spent since, once', async () => {
    await add(a, 500);
    expect(await both()).toEqual([500, 500]);
    await add(a, 30);
    await add(b, -120);
    expect(await both()).toEqual([410, 410]);
    expect(await both()).toEqual([410, 410]);
  });

  it('does not add the starting tokens a new browser gives itself', async () => {
    await add(a, 5000);
    await a.tokens.sharedHoldings('bob');
    await add(b, 100);
    expect(await both()).toEqual([5000, 5000]);
  });

  it('does not add a copy of the same holding that a peer handed back', async () => {
    await add(a, 50);
    await a.tokens.sharedHoldings('bob');
    await add(a, 20);
    await b.balance.saveProfileTokenHolding({ ...(await a.balance.getProfileTokenHolding('bob', 't'))!, fromPeer: true });
    await b.tokens.sharedHoldings('bob');
    await add(b, -5);
    expect(await both()).toEqual([65, 65]);
  });

  it('counts a tip that both devices took from the ledger once', async () => {
    await add(a, 50);
    await both();
    ledger.push({ id: 'tip1', to: 'bob', amount: 7 });
    const tip = { id: 'tip1', from: 'kim', to: 'bob', tokenId: 't', ticker: 'BOB', creatorUserId: 'bob', amount: 7 };
    for (const d of [a, b]) await d.balance.applyCreatorTokenTips('bob', [tip]);
    expect(await both()).toEqual([57, 57]);
    // And one that only reached here through the other device is not applied again.
    ledger.push({ id: 'tip2', to: 'bob', amount: 1 });
    await a.balance.applyCreatorTokenTips('bob', [{ ...tip, id: 'tip2', amount: 1 }]);
    await both();
    await b.balance.applyCreatorTokenTips('bob', [{ ...tip, id: 'tip2', amount: 1 }]);
    expect(await both()).toEqual([58, 58]);
  });

  const tip = (id: string, amount: number) => ({ id, from: amount > 0 ? 'kim' : 'bob', to: amount > 0 ? 'bob' : 'kim', tokenId: 't', ticker: 'BOB', creatorUserId: 'bob', amount: Math.abs(amount) });

  it.each([[20, 520], [-20, 480]])('keeps the real holding when a new browser took a tip of %i from the ledger first', async (amount, left) => {
    await add(a, 500);
    await a.tokens.sharedHoldings('bob');
    await new Promise((go) => setTimeout(go, 5));
    ledger.push(tip('tip1', amount));
    for (const d of [a, b]) await d.balance.applyCreatorTokenTips('bob', [tip('tip1', amount)]);
    expect(await both()).toEqual([left, left]);
    await add(b, 5);
    expect(await both()).toEqual([left + 5, left + 5]);
  });

  it('waits with a holding handed back before the ledger has its tips', async () => {
    await add(a, 50);
    ledger.push(tip('tip1', 20));
    await a.balance.applyCreatorTokenTips('bob', [tip('tip1', 20)]);
    await a.tokens.sharedHoldings('bob');
    await b.balance.saveProfileTokenHolding({ ...(await a.balance.getProfileTokenHolding('bob', 't'))!, fromPeer: true });
    ledger.length = 0;
    // Held, but not to be told yet, and nothing of it is noted down.
    expect([...await b.tokens.sharedHoldings('bob')]).toEqual([['t', undefined]]);
    const other: Tokens.SharedHolding = { ticker: 'BOB', creatorUserId: 'bob', base: { v: 1, at: 1 }, tips: {}, rows: {} };
    await b.tokens.acceptSharedHolding('bob', 't', other);
    expect(await held(b)).toBe(70);
    ledger.push(tip('tip1', 20), tip('tip2', 30));
    for (const d of [a, b]) await d.balance.applyCreatorTokenTips('bob', [tip('tip1', 20), tip('tip2', 30)]);
    expect(await both()).toEqual([100, 100]);
  });

  it('learns a tip its ledger lacks from the other device', async () => {
    await add(a, 50);
    ledger.push(tip('tip1', 20));
    await a.balance.applyCreatorTokenTips('bob', [tip('tip1', 20)]);
    const [[, sent]] = await a.tokens.sharedHoldings('bob');
    await b.balance.saveProfileTokenHolding({ ...(await a.balance.getProfileTokenHolding('bob', 't'))!, fromPeer: true });
    ledger.length = 0;
    await b.tokens.acceptSharedHolding('bob', 't', structuredClone(sent!));
    expect(await held(b)).toBe(70);
    expect((await b.tokens.sharedHoldings('bob')).get('t')).toEqual(sent);
  });

  it('does not hand one member the notes of another with a transfer', async () => {
    await add(a, 50);
    ledger.push(tip('tip1', 20));
    await a.balance.applyCreatorTokenTips('bob', [tip('tip1', 20)]);
    await a.balance.saveProfileTokenHolding({ ...(await a.balance.getProfileTokenHolding('bob', 't'))!, fromPeer: true });
    await a.balance.transferProfileTokens('bob', 'ann', 't', 10);
    const ann = (await a.balance.getProfileTokenHolding('ann', 't'))!;
    expect([ann.amount, ann.ledgerTips, ann.fromPeer]).toEqual([10, undefined, undefined]);
  });

  it('refuses what makes no sense', () => {
    expect(a.tokens.isSharedHolding({ ticker: 'x', creatorUserId: 'y', base: { v: 1, at: 1 }, tips: {}, rows: {} })).toBe(true);
    for (const bad of [null, {}, { ticker: 'x', creatorUserId: 'y', base: { v: NaN, at: 1 }, tips: {}, rows: {} }]) expect(a.tokens.isSharedHolding(bad)).toBe(false);
  });
});
