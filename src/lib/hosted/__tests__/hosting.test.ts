import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { SiteContent } from '@/lib/sites/siteDocument';

const m = vi.hoisted(() => ({ me: { id: '' } as { id: string } | null, head: null as { hash: string; removed?: true } | null, content: null as unknown, award: vi.fn() }));
vi.mock('@/lib/auth', () => ({ getCurrentUser: () => m.me }));
vi.mock('@/lib/p2p/nodeIdentity', () => ({ loadOrCreateNodeId: () => 'host' }));
vi.mock('@/lib/sites/siteStore', () => ({
  hydrateSites: async () => {}, headOf: () => m.head, getSite: async () => m.head && { head: m.head, content: m.content },
}));
const share = vi.hoisted(() => ({ files: vi.fn(() => true), wait: vi.fn(async (_what: number | string) => true) }));
vi.mock('@/lib/p2p/backgroundSharing', () => ({ sharesFiles: share.files, waitToShare: share.wait }));
vi.mock('../pageVault', () => ({ award: m.award, settleWins: async () => {}, vaultNotice: async () => null }));

const { attachHostedHost, ownMesh } = await import('../hostedHost');
const { HostedVisit } = await import('../hostedVisit');
const { hostedNotice } = await import('../hostedPage');
const { publishHosted, changeHosted } = await import('../hostedStore');
const { HOSTED_CHANNEL } = await import('../hostedWire');
type HostedMesh = import('../hostedWire').HostedMesh;

const AUTHOR = 'aaaaaaaaaaaaaaaa';
const ANN = 'bbbbbbbbbbbbbbbb';
const PAGE = `quiz~${AUTHOR}`;
const SECRET = 'xyzzy';
const VIEW: SiteContent = { title: 'Quiz', html: '<p>Say the word</p>', css: '', js: '' };

/** Two devices and the link between them. `proven` is what each has seen the other prove. */
class Link {
  up = true;
  proven = new Map([['peer-host', AUTHOR as string | undefined], ['peer-ann', ANN]]);
  wire: Array<{ from: string; text: string }> = [];
  private inbox = new Map<string, Set<(from: string, payload: unknown) => void>>();
  private changed = new Set<() => void>();
  mesh(me: string, other: string): HostedMesh {
    const mine = new Set<(from: string, payload: unknown) => void>();
    this.inbox.set(me, mine);
    return {
      send: async (_channel, to, payload) => {
        if (!this.up) return false;
        this.wire.push({ from: me, text: (payload as { text: string }).text });
        setTimeout(() => this.inbox.get(to)?.forEach((fn) => fn(me, payload)));
        return true;
      },
      onMessage: (_channel, fn) => { mine.add(fn); return () => { mine.delete(fn); }; },
      getPeerIds: () => (this.up ? [other] : []),
      onPeersChange: (fn) => { this.changed.add(fn); fn(); return () => { this.changed.delete(fn); }; },
      provenUserId: (id) => (this.up ? this.proven.get(id) : undefined),
    };
  }
  set(up: boolean) { this.up = up; this.changed.forEach((fn) => fn()); }
}

const calls = vi.fn();
const rules = () => ({
  call: async (fn: 'start' | 'play', args: object) => {
    calls(fn);
    const { input } = args as { input?: unknown };
    if (input === 'crash') throw new Error('rules broke');
    return JSON.stringify(fn === 'start' ? { state: { word: SECRET }, show: 'Say it' } : { state: { word: SECRET }, show: 'Heard', win: input === SECRET });
  },
  stop: vi.fn(),
});

let link: Link;
let stops: Array<() => void>;
const publish = async (view = VIEW, hash = 'v1') => {
  m.head = { hash };
  m.content = hostedNotice(view, 'peer-host');
  await publishHosted({ address: PAGE, owner: AUTHOR, view, rules: `// ${SECRET}` });
};
const visit = () => {
  const v = new HostedVisit({ address: PAGE, authorId: AUTHOR, hostPeerId: 'peer-host' }, link.mesh('peer-ann', 'peer-host'));
  stops.push(() => v.stop());
  v.start();
  return v;
};
const until = (check: () => void) => vi.waitFor(check, { interval: 5 });

beforeEach(async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  m.me = { id: AUTHOR };
  m.award.mockReset().mockResolvedValue({ micros: 1_000_000, ticker: 'TOK' });
  calls.mockClear();
  link = new Link();
  await changeHosted(PAGE, () => undefined);
  await publish();
  stops = [attachHostedHost(link.mesh('peer-host', 'peer-ann'), rules)];
});
afterEach(() => { for (const stop of stops) stop(); vi.unstubAllGlobals(); });

it('sends the view and the answers, never the rules or the state', async () => {
  const v = visit();
  await until(() => expect(v.getState()).toMatchObject({ status: 'live', view: VIEW, result: { show: 'Say it' } }));
  v.input(JSON.stringify('hello'));
  await until(() => expect(v.getState().result).toMatchObject({ show: 'Heard', won: false }));
  expect(m.award).not.toHaveBeenCalled();
  expect(link.wire.filter((w) => w.from === 'peer-host').map((w) => w.text).join()).not.toContain(SECRET);
});

it('sends the page only while files are shared, and lets moves and the author’s own visit through', async () => {
  share.files.mockReturnValue(false);
  share.wait.mockResolvedValue(false);
  try {
    const v = visit();
    await until(() => expect(v.getState()).toMatchObject({ status: 'closed', view: null }));
    expect(calls).not.toHaveBeenCalled();
    expect(link.wire.some((w) => w.text.includes('Say the word'))).toBe(false);

    const own = new HostedVisit({ address: PAGE, authorId: AUTHOR, hostPeerId: 'here' }, ownMesh(AUTHOR));
    stops.push(() => own.stop());
    own.start();
    await until(() => expect(own.getState().status).toBe('live'));

    share.wait.mockResolvedValue(true);
    await vi.waitFor(() => expect(v.getState().status).toBe('live'), { timeout: 5_000 });
    expect(share.wait).toHaveBeenLastCalledWith(JSON.stringify(VIEW), expect.any(Number));
    share.wait.mockClear().mockResolvedValue(false);
    v.input(JSON.stringify('hello'));
    await until(() => expect(v.getState().result).toMatchObject({ show: 'Heard' }));
    expect(share.wait).not.toHaveBeenCalled();
  } finally {
    share.files.mockReturnValue(true);
    share.wait.mockResolvedValue(true);
  }
});

it('pays the account proven on the link, whatever the message says', async () => {
  const v = visit();
  await until(() => expect(v.getState().status).toBe('live'));
  const text = JSON.stringify({ t: 'input', page: PAGE, n: 1, data: JSON.stringify(SECRET), userId: 'cccccccccccccccc', player: 'cccccccccccccccc' });
  await link.mesh('peer-ann', 'peer-host').send(HOSTED_CHANNEL, 'peer-host', { id: 'x', i: 0, of: 1, text });
  await until(() => expect(m.award).toHaveBeenCalledTimes(1));
  expect(m.award).toHaveBeenCalledWith(PAGE, ANN, true);
});

it('runs nothing for somebody whose account is not proven', async () => {
  link.proven.set('peer-ann', undefined);
  const v = visit();
  await until(() => expect(link.wire.some((w) => w.text.includes('unproven'))).toBe(true));
  expect(calls).not.toHaveBeenCalled();
  link.proven.set('peer-ann', ANN);
  await until(() => expect(v.getState().status).toBe('live'));
});

it('asks nothing of a device that did not prove to be the author’s', async () => {
  link.proven.set('peer-host', ANN);
  const v = visit();
  await new Promise((done) => setTimeout(done, 30));
  expect(v.getState().status).toBe('connecting');
  expect(link.wire).toEqual([]);
});

it('pauses with the host offline, counts nothing meanwhile, and goes on in the same round', async () => {
  const v = visit();
  await until(() => expect(v.getState().status).toBe('live'));
  link.set(false);
  expect(v.getState().status).toBe('paused');
  v.input(JSON.stringify(SECRET));
  link.set(true);
  await until(() => expect(v.getState().status).toBe('live'));
  expect(m.award).not.toHaveBeenCalled();
  expect(calls.mock.calls).toEqual([['start']]);
});

it('notices a host that went silent though the link still looks open', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    const v = visit();
    await until(() => expect(v.getState().status).toBe('live'));
    await vi.advanceTimersByTimeAsync(20_000);
    expect(v.getState().status).toBe('live');
    stops[0]();
    await vi.advanceTimersByTimeAsync(17_000);
    expect(v.getState().status).toBe('paused');
  } finally { vi.useRealTimers(); }
});

it('refuses what is malformed, too large or too fast, before any rule runs', async () => {
  const v = visit();
  await until(() => expect(v.getState().status).toBe('live'));
  calls.mockClear();
  const annMesh = link.mesh('peer-ann', 'peer-host');
  const sendAsAnn = (text: string) => annMesh.send(HOSTED_CHANNEL, 'peer-host', { id: crypto.randomUUID(), i: 0, of: 1, text });
  const say = (message: object) => sendAsAnn(JSON.stringify(message));
  await say({ t: 'input', page: PAGE, n: 1, data: '{not json' });
  await say({ t: 'input', page: PAGE, n: 1, data: JSON.stringify('x'.repeat(5000)) });
  await say({ t: 'input', page: PAGE, n: -1, data: '1' });
  await say({ t: 'input', page: '../quiz', n: 1, data: '1' });
  await say({ t: 'win', page: PAGE, n: 1, data: '1' });
  await sendAsAnn('x'.repeat(20_000));
  await new Promise((done) => setTimeout(done, 30));
  expect(calls).not.toHaveBeenCalled();
  for (let n = 1; n <= 100; n++) await say({ t: 'input', page: PAGE, n, data: '1' });
  await until(() => expect(link.wire.filter((w) => w.text.includes('"busy"')).length).toBeGreaterThan(70));
  expect(calls.mock.calls.length).toBeLessThan(30);
});

it('starts players again on a new version, and closes when the page no longer names this device', async () => {
  const v = visit();
  await until(() => expect(v.getState().status).toBe('live'));
  await publish({ ...VIEW, html: '<p>New</p>' }, 'v2');
  v.input('1');
  await until(() => expect(v.getState()).toMatchObject({ status: 'live', views: 2, view: { html: '<p>New</p>' } }));
  // Published from another device since.
  m.head = { hash: 'v3' };
  m.content = hostedNotice(VIEW, 'peer-other');
  v.input(JSON.stringify(SECRET));
  await until(() => expect(v.getState().status).toBe('closed'));
  expect(m.award).not.toHaveBeenCalled();
});

it('closes when its author signs out', async () => {
  m.me = null;
  const v = visit();
  await until(() => expect(v.getState().status).toBe('closed'));
  expect(calls).not.toHaveBeenCalled();
});

it('says when the rules fail, and starts them afresh', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const v = visit();
  await until(() => expect(v.getState().status).toBe('live'));
  v.input(JSON.stringify('crash'));
  await until(() => expect(v.getState()).toMatchObject({ status: 'paused', failed: true }));
  await until(() => expect(v.getState()).toMatchObject({ status: 'live', failed: false }));
});

it('lets the author play on their own device', async () => {
  const v = new HostedVisit({ address: PAGE, authorId: AUTHOR, hostPeerId: 'here' }, ownMesh(AUTHOR));
  stops.push(() => v.stop());
  v.start();
  await until(() => expect(v.getState().status).toBe('live'));
  v.input(JSON.stringify(SECRET));
  await until(() => expect(m.award).toHaveBeenCalledWith(PAGE, AUTHOR, true));
});
