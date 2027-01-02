import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { becomingOf, closeBecoming, keepBecoming } from './store';

let factory: IDBFactory;
beforeEach(() => { closeBecoming(); factory = new IDBFactory(); vi.stubGlobal('indexedDB', factory); });
afterEach(() => { closeBecoming(); vi.unstubAllGlobals(); });

describe('personal milestones', () => {
  it('are additive, account-bound, and survive closing the store', async () => {
    await Promise.all([keepBecoming('ana', { id: 'good-neighbour' }), keepBecoming('ana', { id: 'first-steps' })]);
    await keepBecoming('ana', { id: 'good-neighbour' });
    await keepBecoming('bob', { id: 'small-steps' });
    closeBecoming();
    expect((await becomingOf('ana')).records.map(r => r.id).sort()).toEqual(['first-steps', 'good-neighbour']);
    expect((await becomingOf('bob')).records.map(r => r.id)).toEqual(['small-steps']);
    expect((await becomingOf('stranger')).records).toEqual([]);
  });
  it('does not store the account or milestone name as plaintext', async () => {
    await keepBecoming('private-member', { id: 'ask-for-support' });
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = factory.open('swarm-becoming'); req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error);
    });
    const rows = await new Promise<Record<string, unknown>[]>(resolve => {
      const req = db.transaction('badges').objectStore('badges').getAll(); req.onsuccess = () => resolve(req.result);
    });
    db.close();
    const stored = Object.values(rows[0]).map(value => typeof value === 'string' ? value : new TextDecoder().decode(value as ArrayBuffer)).join('|');
    expect(stored).not.toContain('private-member');
    expect(stored).not.toContain('ask-for-support');
    await expect(keepBecoming('private-member', {id: 'not-a-badge'})).rejects.toThrow();
  });
});
