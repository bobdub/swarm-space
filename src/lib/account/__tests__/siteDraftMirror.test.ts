import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// Two browsers in one process: each has its own databases.
interface Device { idb: IDBFactory; meta: Map<string, unknown> }
let here: Device;
vi.mock('@/lib/store', () => ({
  get: async (_s: string, k: string) => structuredClone(here.meta.get(k)),
  getAll: async () => [],
  put: async (_s: string, v: { k: string }) => { here.meta.set(v.k, structuredClone(v)); },
}));
let clock = Date.parse('2026-12-27T00:00:00.000Z');
vi.mock('@/lib/time/networkClock', () => ({ networkNow: () => clock }));
vi.mock('@/lib/auth', () => ({ getCurrentUser: () => ({ id: 'bob' }) }));

import { createShare, listShares, listVersions } from '@/lib/hotbox/hotboxStore';
import { onSiteWork, registerEditor } from '@/lib/sites/draftChanges';
import { closeSiteDrafts, deleteDraft, getDraft, listDrafts, saveDraft, type SiteDraft } from '@/lib/sites/siteDrafts';
import { hydrateMedia, putMedia, readMedia } from '@/lib/sites/siteMedia';
import { hashBytes } from '@/lib/sites/siteRecord';
import { acceptDraftFile, draftFile, filesDraftsLack } from '@/lib/sites/siteStore';
import { AccountFiles } from '../accountFiles';
import { DRAFTS_IN_PARCEL, draftsForParcel, withoutDrafts, type AccountMesh } from '../accountMirror';
import { acceptAccountRecords, accountRecords, type SentRecord } from '../accountRecords';
import { RECORD_KINDS, SITE_DRAFTS } from '../recordKinds';

const drafts = RECORD_KINDS.filter((kind) => kind.name === SITE_DRAFTS);
let a: Device;
let b: Device;
const browser = (): Device => ({ idb: new IDBFactory(), meta: new Map() });
const on = async <T>(d: Device, work: () => Promise<T>): Promise<T> => {
  if (here !== d) {
    here = d;
    closeSiteDrafts();
    vi.stubGlobal('indexedDB', d.idb);
    await hydrateMedia();
  }
  return work();
};
const look = (d: Device, who = 'bob') => on(d, () => accountRecords(who, drafts));
const carry = async (from: Device, to: Device, who = 'bob', kinds = drafts) => {
  tick();
  const sent = JSON.parse(JSON.stringify(await look(from, who)));
  return on(to, () => acceptAccountRecords(who, sent, kinds));
};
const settle = async () => {
  for (let i = 0; i < 6; i++) if (![await carry(a, b), await carry(b, a)].includes(true)) return;
  throw new Error('never settled');
};
const tick = (ms = 1_000) => { vi.setSystemTime(clock += ms); };
const draft = (id: string, html: string, more: Partial<SiteDraft> = {}): SiteDraft => {
  tick();
  return { id, name: id, content: { title: id, html, css: '', js: '' }, updatedAt: clock, changed: true, ...more };
};
const write = (d: Device, id: string, html: string, more?: Partial<SiteDraft>, who = 'bob') => on(d, () => saveDraft(who, draft(id, html, more)));
const pages = (d: Device, who = 'bob') => on(d, async () => Object.fromEntries((await listDrafts(who)).map((one) => [one.id, one.content.html])));

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: clock });
  [a, b] = [browser(), browser()];
  await look(a);
  await look(b);
});

describe('site drafts on two devices', () => {
  it('are the same on both after an edit on either, and then settle', async () => {
    await write(a, 'one', 'from a', { hosted: { rules: 'r' }, published: { address: 'one~bob', updatedAt: 5 } });
    await write(b, 'two', 'from b');
    await settle();
    expect(await on(b, () => getDraft('bob', 'one'))).toEqual(await on(a, () => getDraft('bob', 'one')));
    await write(b, 'one', 'edited on b');
    await settle();
    expect(await pages(a)).toEqual({ one: 'edited on b', two: 'from b' });
    expect(await pages(b)).toEqual(await pages(a));
    const before = await look(a);
    tick(60_000);
    expect(await look(a)).toEqual(before);
    expect(await look(b)).toEqual(expect.arrayContaining(before));
  });

  it('deletes everywhere, with its versions and shares, and a device that was away does not bring it back', async () => {
    await write(a, 'one', 'x');
    await settle();
    await on(b, () => createShare('one', 60_000));
    await on(a, () => deleteDraft('bob', 'one'));
    await settle();
    expect(await pages(b)).toEqual({});
    expect(await on(b, listShares)).toEqual([]);
    await settle();
    expect(await pages(a)).toEqual({});
  });

  it('fills a cleared browser again instead of emptying the other', async () => {
    await write(a, 'one', 'x');
    await settle();
    // The drafts alone went, and one was started before anybody looked.
    b.idb = new IDBFactory();
    here = a;
    await write(b, 'two', 'y');
    await settle();
    await settle();
    expect(await pages(a)).toEqual({ one: 'x', two: 'y' });
    expect(await pages(b)).toEqual({ one: 'x', two: 'y' });
    b = browser();
    await settle();
    await settle();
    expect(await pages(a)).toEqual({ one: 'x', two: 'y' });
    expect(await pages(b)).toEqual({ one: 'x', two: 'y' });
  });

  it('keeps two accounts in one browser, and its guests, apart', async () => {
    await write(a, 'hers', 'ann', {}, 'ann');
    await write(a, 'guests', 'guest', {}, 'guest');
    await write(a, 'his', 'bob');
    await settle();
    expect(await pages(b)).toEqual({ his: 'bob' });
    expect([await pages(b, 'ann'), await pages(b, 'guest')]).toEqual([{}, {}]);
    await on(a, () => deleteDraft('bob', 'his'));
    await settle();
    expect(await pages(a, 'ann')).toEqual({ hers: 'ann' });
  });

  it('refuses what no editor could have saved', async () => {
    const value = draft('one', 'x');
    const bad = [{ ...value, id: 'two' }, { ...value, content: { title: 'x' } }, { ...value, hosted: { rules: 1 } },
      { ...value, content: { ...value.content, media: [{ name: 'a.png', type: 'image/png', hash: 'nope', size: 1 }] } }];
    for (const one of bad) expect(await on(a, () => acceptAccountRecords('bob', [{ kind: SITE_DRAFTS, id: 'one', at: clock, value: one }], drafts))).toBe(false);
  });
});

describe('edits on both at once', () => {
  it('the later one wins, and the page as this device had it stays among its versions', async () => {
    await write(a, 'one', 'first');
    await settle();
    await write(a, 'one', 'a wrote');
    await write(b, 'one', 'b wrote later');
    await settle();
    expect([await pages(a), await pages(b)]).toEqual([{ one: 'b wrote later' }, { one: 'b wrote later' }]);
    const kept = () => on(a, async () => (await listVersions('one')).map((v) => v.content.html));
    expect(await kept()).toEqual(['a wrote']);
    // While b goes on writing, a's list doesn't fill up.
    for (const html of ['b2', 'b3', 'b4']) { await write(b, 'one', html); await settle(); }
    expect(await kept()).toEqual(['a wrote']);
  });

  it('never writes over what was typed between looking and writing', async () => {
    await write(a, 'one', 'first');
    await settle();
    for (const change of [() => write(b, 'one', 'from b'), () => on(b, () => deleteDraft('bob', 'one'))]) {
      await change();
      tick();
      const typing = [{ ...drafts[0], write: async (...args: Parameters<typeof drafts[0]['write']>) => {
        await saveDraft('bob', draft('one', 'typed just now'));
        await drafts[0].write(...args);
      } }];
      await carry(b, a, 'bob', typing);
      expect(await pages(a)).toEqual({ one: 'typed just now' });
      await settle();
      expect(await pages(b)).toEqual({ one: 'typed just now' });
    }
  });

  it('counts what still waits in an open editor, and tells the editor what changed', async () => {
    await write(a, 'one', 'first');
    await settle();
    await write(b, 'one', 'from b');
    const waiting = draft('one', 'typed, not saved');
    let left = [waiting];
    const close = registerEditor(async () => { if (here === a) for (const one of left.splice(0)) await saveDraft('bob', one); });
    const told: unknown[] = [];
    const stop = onSiteWork((change) => { if (here === a) told.push(change); });
    await settle();
    expect(await pages(b)).toEqual({ one: 'typed, not saved' });
    expect(told).toEqual([]);
    await write(b, 'one', 'then b');
    await settle();
    expect(told).toEqual([{ kind: 'draft', owner: 'bob', id: 'one' }]);
    left = [];
    close();
    stop();
  });
});

it('puts the last edited drafts in a parcel up to its share, and none when even that is too much', () => {
  const record = (id: string, at: number, chars: number, kind = SITE_DRAFTS): SentRecord => ({ kind, id, at, look: 'x', value: 'x'.repeat(chars) });
  const gone: SentRecord = { kind: SITE_DRAFTS, id: 'gone', at: 1, look: null };
  const records = [record('old', 1, 400_000), record('new', 3, 800_000), record('mid', 2, 600_000), gone, record('note', 1, 2_000_000, 'notes')];
  const fits = draftsForParcel(records);
  expect(fits.map((r) => r.id)).toEqual(['new', 'mid', 'gone', 'note']);
  expect(JSON.stringify(fits.filter((r) => r.kind === SITE_DRAFTS)).length).toBeLessThan(DRAFTS_IN_PARCEL + 200);
  expect((withoutDrafts({ records: fits, tools: ['t'] }) as { records: SentRecord[] }).records.map((r) => r.id)).toEqual(['gone', 'note']);
});

describe('files of drafts', () => {
  /** Two devices on a wire. Only one works at a time, since they share this process. */
  const link = (proven: string | undefined) => {
    const post: { to: Device; from: string; payload: unknown }[] = [];
    let sent = 0;
    const mesh = (other: string, to: Device): AccountMesh => ({
      send: async (_c, _p, payload) => { sent += 1; post.push({ to, from: other === 'B' ? 'A' : 'B', payload: structuredClone(payload) }); return true; },
      onMessage: () => () => undefined,
      getConnectedPeerIds: () => [other],
      provenUserId: () => proven,
    });
    const now = () => clock;
    const own = { lacking: filesDraftsLack, read: draftFile, accept: acceptDraftFile };
    const [fa, fb] = [new AccountFiles(mesh('B', b), () => 'bob', own, now), new AccountFiles(mesh('A', a), () => 'bob', own, now)];
    const run = async () => {
      await on(a, () => fa.tick());
      await on(b, () => fb.tick());
      for (let next = post.shift(); next; next = post.shift()) {
        const { to, from, payload } = next;
        await on(to, () => (to === a ? fa : fb).receive(from, payload));
      }
    };
    return { run, fa, sent: () => sent };
  };
  const bytes = new Uint8Array(1024 * 1024).map((_, i) => i % 251);
  const file = async (name: string, of: Uint8Array) => ({ name, type: 'image/png', hash: await hashBytes(of), size: of.length });

  it('come over to the other device, whole, once', async () => {
    const small = new Uint8Array([1, 2, 3]);
    const media = [await file('big.png', bytes), await file('small.png', small)];
    await on(a, async () => { await putMedia(bytes); await putMedia(small); });
    await write(a, 'one', '<img src="media/big.png">', { content: { title: 'one', html: '', css: '', js: '', media } });
    await settle();
    expect(await on(b, () => filesDraftsLack('bob'))).toHaveLength(2);
    const { run, sent } = link('bob');
    await run();
    expect(await on(b, async () => hashBytes((await readMedia(media[0].hash))!))).toBe(media[0].hash);
    expect(await on(b, () => filesDraftsLack('bob'))).toEqual([]);
    const before = sent();
    tick(60 * 60_000);
    await run();
    expect(sent()).toBe(before);
  });

  it('are asked for once in a while when no device has them', async () => {
    const media = [await file('lost.png', bytes)];
    await write(a, 'one', 'x', { content: { title: 'one', html: '', css: '', js: '', media } });
    await settle();
    const { run, sent } = link('bob');
    for (let i = 0; i < 5; i++) { await run(); tick(5_000); }
    // One question and one answer each way.
    expect(sent()).toBe(4);
  });

  it('never go to, or come from, anybody else', async () => {
    const media = [await file('big.png', bytes)];
    await on(a, () => putMedia(bytes));
    await write(a, 'one', 'x', { content: { title: 'one', html: '', css: '', js: '', media } });
    await settle();
    for (const who of [undefined, 'friend']) {
      const { run, fa, sent } = link(who);
      await run();
      await on(a, () => fa.receive('B', { id: 'i', i: 0, of: 1, text: JSON.stringify({ kind: 'want', hash: media[0].hash }) }));
      expect(sent()).toBe(0);
    }
    // Nor does a file that no draft uses, or other bytes than its hash says.
    expect(await on(b, () => acceptDraftFile('bob', media[0].hash, bytes.slice(1)))).toBe(false);
    expect(await on(a, async () => draftFile('bob', await putMedia(new Uint8Array([9]))))).toBeNull();
  });
});
