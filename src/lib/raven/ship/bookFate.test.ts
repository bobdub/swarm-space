import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { configureSaves, readVoyage, writeVoyage } from '../save';
import { startVoyage } from '../voyage';
import { BOOK_FATE_INSCRIPTION, BookFate, isPhoto, mementoDate, MAX_MEMENTOS, STARTER_MEMENTOS } from './bookFate';

const photo = 'data:image/jpeg;base64,QUJD';
const day = '1 Felis, Year 8';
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
  it('never loses what another tab added, even after an edit here was refused', async () => {
    const list = Array.from({ length: MAX_MEMENTOS - 1 }, (_, i) => ({ id: `p${i}`, caption: '', date: day }));
    await writeVoyage('bob#book-fate', { ...startVoyage('2027-01-02'), bookFate: list } as never, 0);
    const a = new BookFate('bob'), b = new BookFate('bob'); await Promise.all([a.settled(), b.settled()]);
    await a.add(photo, 'the last page', day);
    await expect(b.add(photo, 'one too many', day)).rejects.toThrow('full');
    await b.remove('p0');
    const c = new BookFate('bob'); await c.settled();
    expect(c.get().photos.at(-1)?.caption).toBe('the last page');
    expect(c.get().photos).toHaveLength(MAX_MEMENTOS - 1);
  });
  it('keeps each photo in a save of its own, and erases it with its page', async () => {
    const a = new BookFate('bob'); await a.add(photo, 'one', day);
    const [{ id, photo: inList }] = a.get().photos;
    expect(inList).toBeUndefined();
    const b = new BookFate('bob'); await b.settled();
    expect(await b.photo(id)).toBe(photo);
    await b.remove(id);
    expect(await b.photo(id)).toBeNull();
    expect(await readVoyage(`bob#book-fate#${id}`)).toBeNull();
  });
  it('still opens an album saved by release 0.595, and adds to it', async () => {
    const old = { id: 'old', photo, caption: 'before', date: '2027-01-02' };
    await writeVoyage('bob#book-fate', { ...startVoyage('2027-01-02'), bookFate: [old] } as never, 0);
    const a = new BookFate('bob'); await a.add(photo, 'after', day);
    const b = new BookFate('bob'); await b.settled();
    expect(b.get().photos.map((p) => p.caption)).toEqual(['before', 'after']);
    expect(await Promise.all(b.get().photos.map((p) => b.photo(p.id)))).toEqual([photo, photo]);
  });
  it('dates a photo by the world calendar', () => {
    expect(mementoDate()).toMatch(/^(Year Day|\d+ [A-Z][a-z]+), Year \d+$/);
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
