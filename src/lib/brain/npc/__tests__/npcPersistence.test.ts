import 'fake-indexeddb/auto';
import { describe, it, expect } from 'vitest';
import { flushNpcStoresSave, loadNpcStores } from '../npcPersistence';
import { restoreInventory } from '../npcChemistry';
import type { Npc } from '../npcTypes';

const db = () => new Promise<IDBDatabase>((resolve, reject) => {
  const req = indexedDB.open('swarm-npcs', 1);
  req.onupgradeneeded = () => req.result.createObjectStore('roster');
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});
const ask = <T,>(req: IDBRequest<T>) => new Promise<T>((resolve, reject) => {
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});

describe('saved stores', () => {
  it('reads them from an older village once, and never changes that record', async () => {
    const old = [{ name: 'Aria', ageYears: 9, inventory: { food: 4 } }, { name: 'AB-255s', ageYears: 3 }];
    const open = await db();
    await ask(open.transaction('roster', 'readwrite').objectStore('roster').put(old, 'roster'));
    expect(await loadNpcStores()).toEqual({ Aria: { food: 4 } });

    restoreInventory('npc-b', { food: 7 });
    flushNpcStoresSave([{ id: 'npc-b', name: 'Beth' } as Npc]);
    const read = () => ask(open.transaction('roster').objectStore('roster').get('stores'));
    await expect.poll(read).toBeTruthy();
    expect((await loadNpcStores())?.Beth.food).toBe(7);
    expect(await ask(open.transaction('roster').objectStore('roster').get('roster'))).toEqual(old);
    open.close();
  });
});
