import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { configureSaves } from '../save';
import { BOOK_FATE_INSCRIPTION, BookFate, isPhoto, MAX_MEMENTOS, STARTER_MEMENTOS } from './bookFate';

const photo = 'data:image/jpeg;base64,QUJD';
const day = '2027-01-01';
beforeEach(() => configureSaves({ indexedDB: new IDBFactory(), dbName: 'test-book-fate' }));
afterEach(() => configureSaves());
describe('Book.Fate', () => {
  it('has the requested inscription and four distinct starter pages', () => {
    expect(BOOK_FATE_INSCRIPTION.join('\n')).toBe('Poem.Encode();\nreality.Rewrite();\nImaginarium.open();\nTransmission.broadcast();\n2027 // YEAR OF THE BEE SHAMAN');
    expect(new Set(STARTER_MEMENTOS.map((m) => m.id)).size).toBe(4);
    expect(STARTER_MEMENTOS.filter((m) => m.caption.includes('recreation'))).toHaveLength(2);
  });
  it('keeps account-private photos across visits, never exposes them to another owner', async () => {
    const a = new BookFate('bob'); await a.settled(); await a.add(photo, 'New year', day);
    const b = new BookFate('bob'), c = new BookFate('otto'); await Promise.all([b.settled(), c.settled()]);
    expect(b.get().photos[0].caption).toBe('New year'); expect(c.get().photos).toEqual([]);
    await b.remove(b.get().photos[0].id);
    const d = new BookFate('bob'); await d.settled(); expect(d.get().photos).toEqual([]);
  });
  it('merges additions by two tabs after checking the current revision', async () => {
    const a = new BookFate('bob'), b = new BookFate('bob'); await Promise.all([a.settled(), b.settled()]);
    await a.add(photo, 'one', day); await b.add(photo, 'two', day);
    const c = new BookFate('bob'); await c.settled();
    expect(c.get().photos.map((p) => p.caption)).toEqual(['one', 'two']);
  });
  it('keeps guests temporary and refuses unbounded or remote images', async () => {
    const a = new BookFate(null); await a.add(photo, 'temporary', day);
    const b = new BookFate(null); expect(b.get().photos).toEqual([]);
    expect(isPhoto('https://example.invalid/image.jpg')).toBe(false);
    expect(isPhoto('data:image/svg+xml;base64,QUJD')).toBe(false);
    expect(isPhoto('data:image/jpeg;base64,' + 'A'.repeat(260001))).toBe(false);
    await expect(a.add('data:text/html;base64,AAAA', '', day)).rejects.toThrow();
    for (let i = 1; i < MAX_MEMENTOS; i++) await a.add(photo, '', day);
    await expect(a.add(photo, '', day)).rejects.toThrow('full');
    expect(a.get().photos).toHaveLength(MAX_MEMENTOS);
  });
});
