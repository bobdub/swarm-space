import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeNotepad, deleteNote, listNotes, saveNote } from '../notepad';

let idb: IDBFactory;
beforeEach(() => { closeNotepad(); idb = new IDBFactory(); vi.stubGlobal('indexedDB', idb); });
afterEach(() => { closeNotepad(); vi.unstubAllGlobals(); });

const rawRecords = async (): Promise<Record<string, unknown>[]> => {
  const db = await new Promise<IDBDatabase>((res) => { const r = idb.open('swarm-notepad'); r.onsuccess = () => res(r.result); });
  const all = await new Promise<Record<string, unknown>[]>((res) => { const r = db.transaction('notes').objectStore('notes').getAll(); r.onsuccess = () => res(r.result); });
  db.close();
  return all;
};

describe('notepad', () => {
  it('keeps notes across reopening, newest first, and deletes them', async () => {
    await saveNote('ana', { id: 'a', text: 'first', updatedAt: 1 });
    await saveNote('ana', { id: 'b', text: 'second', updatedAt: 2 });
    await saveNote('ana', { id: 'a', text: 'first, changed', updatedAt: 3 });
    closeNotepad();
    expect((await listNotes('ana')).notes.map((n) => n.text)).toEqual(['first, changed', 'second']);
    await deleteNote('ana', 'a');
    expect((await listNotes('ana')).notes.map((n) => n.id)).toEqual(['b']);
  });

  it('stores neither the text nor the account id in the clear', async () => {
    await saveNote('ana-account', { id: 'a', text: 'secret plan', updatedAt: 1 });
    const [record] = await rawRecords();
    const seen = Object.values(record).map((v) => (typeof v === 'string' ? v : new TextDecoder('latin1').decode(v as ArrayBuffer))).join('|');
    expect(seen).not.toContain('secret');
    expect(seen).not.toContain('ana-account');
  });

  it("does not show one account another's notes, even if a record is moved", async () => {
    await saveNote('ana', { id: 'a', text: 'mine', updatedAt: 1 });
    await saveNote('bo', { id: 'b', text: 'his', updatedAt: 1 });
    expect((await listNotes('bo')).notes.map((n) => n.id)).toEqual(['b']);

    const records = await rawRecords();
    const [bos, anas] = ['b', 'a'].map((id) => records.find((r) => r.id === id)!);
    const db = await new Promise<IDBDatabase>((res) => { const r = idb.open('swarm-notepad'); r.onsuccess = () => res(r.result); });
    await new Promise<void>((res) => { const tx = db.transaction('notes', 'readwrite'); tx.objectStore('notes').put({ ...anas, owner: bos.owner }); tx.oncomplete = () => res(); });
    db.close();
    const seen = await listNotes('bo');
    expect(seen.notes.map((n) => n.id)).toEqual(['b']);
    expect(seen.unreadable).toBe(1);
  });
});
