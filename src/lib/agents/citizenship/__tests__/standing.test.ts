import { describe, expect, it } from 'vitest';
import { ENTRY_PROOF_CUTOFF_MS } from '@/lib/blockchain/issuance';
import { FADEOUT_WINDOW_MS } from '@/lib/p2p/contentLifecycle';
import { activeCitizens, CARE_MS, careTime, emptyLedger, MAX_ACTIVE_CITIZENS, readBlock, readLedger, standingAt } from '../standing';
import { block, DAY, founding, newMember, newParties, newRecord, presence, signedBy, START } from './helpers';

const granted = async (caretaker?: Awaited<ReturnType<typeof newMember>>) => {
  const parties = await newParties(caretaker);
  const record = await newRecord(parties);
  return { ...parties, record, tx: await founding(parties.caretaker, record) };
};

describe('citizens on the ledger', () => {
  it('asks for 90 days of care', () => {
    expect(CARE_MS).toBe(90 * DAY);
    expect(careTime(START, START + 89 * DAY)).toMatchObject({ ready: false, left: DAY });
    expect(careTime(START, START + 90 * DAY).ready).toBe(true);
  });

  it('counts a grant once a block carries it, and not before blocks prove their entries', async () => {
    const { entity, tx } = await granted();
    expect((await readLedger([block(START, [tx])])).citizens.get(entity.id)).toMatchObject({ since: START, lastSeen: START, retiredAt: null });
    expect((await readLedger([block(ENTRY_PROOF_CUTOFF_MS - 1, [tx])])).citizens.size).toBe(0);
  });

  it('takes no grant that was changed, paid short, or sent by someone else', async () => {
    const { caretaker, entity, record, tx } = await granted();
    const other = await newMember();
    const wrong = [
      { ...tx, amount: 0 }, { ...tx, signature: '' }, await founding(caretaker, record, { amount: 0 }), await founding(caretaker, record, { to: entity.id }),
      await founding(other, record), await founding(caretaker, { ...record, entity: { ...record.entity, name: 'Else' } }),
      await founding(caretaker, { ...record, coinId: 'another' }),
    ];
    for (const one of wrong) expect((await readLedger([block(START, [one])])).citizens.size).toBe(0);
  });

  it('allows three active citizens and refuses the fourth for good, even once a place is free', async () => {
    const caretaker = await newMember();
    const all = await Promise.all([1, 2, 3, 4, 5].map(() => granted(caretaker)));
    const ledger = await readLedger([block(START, all.slice(0, 4).map(({ tx }) => tx))]);
    expect(activeCitizens(ledger, caretaker.id)).toHaveLength(MAX_ACTIVE_CITIZENS);
    expect(ledger.refused.map(({ record }) => record.entity.id)).toEqual([all[3].entity.id]);

    // Two stay present; the first falls silent and its place comes free.
    await readBlock(ledger, block(START + 10 * DAY, [await presence(all[1].entity), await presence(all[2].entity)]));
    await readBlock(ledger, block(START + 20 * DAY, [await founding(caretaker, all[3].record), all[4].tx]));
    expect(ledger.citizens.get(all[0].entity.id)?.retiredAt).toBe(START + FADEOUT_WINDOW_MS);
    expect(ledger.citizens.has(all[3].entity.id)).toBe(false);
    expect(ledger.citizens.get(all[4].entity.id)?.retiredAt).toBeNull();
    // The refused agent may still get a new promise, on a new coin, when there is room.
    await readBlock(ledger, block(START + 40 * DAY));
    await readBlock(ledger, block(START + 40 * DAY, [await founding(caretaker, await newRecord(all[3]))]));
    expect(ledger.citizens.get(all[3].entity.id)?.since).toBe(START + 40 * DAY);
  });

  it('uses a coin, a bot and an account once', async () => {
    const first = await granted();
    const sameCoin = await newParties(first.caretaker);
    const sameBot = { ...await newParties(first.caretaker), bot: first.bot };
    const again = await Promise.all([
      newRecord(sameCoin, { coinId: first.record.coinId }), newRecord(sameBot), newRecord({ ...await newParties(first.caretaker), entity: first.entity }),
    ]);
    const ledger = await readLedger([block(START, [first.tx, ...await Promise.all(again.map((record) => founding(first.caretaker, record)))])]);
    expect([...ledger.citizens.keys()]).toEqual([first.entity.id]);
  });

  it('retires after 15 silent days, and nothing brings an entity back', async () => {
    const { entity, tx } = await granted();
    const ledger = await readLedger([block(START, [tx])]);
    await readBlock(ledger, block(START + 15 * DAY, [await presence(entity)]));
    expect(ledger.citizens.get(entity.id)).toMatchObject({ lastSeen: START + 15 * DAY, retiredAt: null });
    await readBlock(ledger, block(START + 30 * DAY + 1, [await presence(entity)], entity.id));
    await readBlock(ledger, block(START + 31 * DAY, [await presence(entity)]));
    expect(ledger.citizens.get(entity.id)).toMatchObject({ lastSeen: START + 15 * DAY, retiredAt: START + 30 * DAY });
    expect(standingAt(ledger.citizens.get(entity.id)!, START + 31 * DAY)).toBe('retired');
  });

  it('takes the entity’s own signature or block as life, and nothing others do', async () => {
    const { entity, caretaker, tx } = await granted();
    const life = async (...blocks: ReturnType<typeof block>[]) => (await readLedger([block(START, [tx]), ...blocks])).citizens.get(entity.id)!.lastSeen;
    expect(await life(block(START + DAY, [], entity.id))).toBe(START + DAY);
    expect(await life(block(START + DAY, [await signedBy(entity, { type: 'token_transfer', to: caretaker.id, amount: 1 })]))).toBe(START + DAY);
    expect(await life(block(START + DAY, [await signedBy(caretaker, { type: 'token_transfer', to: entity.id, amount: 1 })]))).toBe(START);
    expect(await life(block(START + DAY, [{ ...await presence(entity), signature: 'pending' }]))).toBe(START);
  });

  it('does not call an entity retired while its own blocks are behind', async () => {
    const { entity, tx } = await granted();
    const citizen = (await readLedger([block(START, [tx])])).citizens.get(entity.id)!;
    expect(standingAt(citizen, START + 15 * DAY)).toBe('active');
    expect(standingAt(citizen, START + 16 * DAY)).toBe('behind');
  });

  it('starts empty', () => expect(emptyLedger().citizens.size).toBe(0));
});
