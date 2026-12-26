import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, expect, it, vi } from 'vitest';
import type { SiteContent } from '@/lib/sites/siteDocument';

const m = vi.hoisted(() => ({ me: null as { id: string; _guest?: boolean } | null, sites: new Map<string, unknown>(), removed: new Set<string>(), refuse: false }));
vi.mock('@/lib/auth', () => ({ getCurrentUser: () => m.me }));
vi.mock('@/lib/p2p/nodeIdentity', () => ({ loadOrCreateNodeId: () => 'host' }));
vi.mock('@/lib/sites/siteMedia', () => ({ mediaUrls: async () => new Map() }));
vi.mock('@/lib/sites/siteStore', () => ({
  SITE_VIEW_MAX: 2_000_000,
  findSites: async (name: string) => [...m.sites.keys()].filter((address) => address.split('~')[0] === name),
  headOf: (address: string) => (m.removed.has(address) ? { removed: true } : undefined),
  getSite: async (address: string) => m.sites.get(address) ?? null,
  publishSite: async ({ address, content }: { address: string; content: SiteContent }) => {
    if (m.refuse) return { ok: false, message: 'Not now.' };
    const full = `${address.split('~')[0]}~${m.me!.id}`;
    m.sites.set(full, { content });
    return { ok: true, site: { address: full } };
  },
}));
vi.stubGlobal('indexedDB', new IDBFactory());

const { publishGame, entryProblem } = await import('../publishGame');
const { getOwnGame } = await import('../arcadeStore');
const { readListing } = await import('../gameListing');
const ME = 'aaaaaaaaaaaaaaaa';
const entry = { title: 'Bee Game', blurb: '', cover: '', html: '<p>one</p>' };
const listed = (address: string) => readListing((m.sites.get(address) as { content: SiteContent }).content);

beforeEach(() => { m.me = { id: ME }; m.sites.clear(); m.removed.clear(); m.refuse = false; });

it('keeps the game here and tells the others only its hash and its host', async () => {
  const address = await publishGame({ ...entry, priceSwarm: 3 });
  expect(address).toBe(`bee-game~${ME}`);
  const own = await getOwnGame(address, ME);
  expect(own).toMatchObject({ html: '<p>one</p>', priceSwarm: 3 });
  expect(listed(address)).toMatchObject({ priceSwarm: 3, copy: { hash: own!.hash, size: 10, host: 'peer-host' } });
  expect(JSON.stringify(m.sites.get(address))).not.toContain('<p>one</p>');
});

it('keeps the game when only its price changes, and the old price for whoever just paid it', async () => {
  const address = await publishGame({ ...entry, title: 'Price Game', priceSwarm: 3 });
  await publishGame({ ...entry, address, html: undefined, priceSwarm: 4 });
  expect(await getOwnGame(address, ME)).toMatchObject({ html: '<p>one</p>', priceSwarm: 4, earlier: [{ priceSwarm: 3 }] });
  m.refuse = true;
  await expect(publishGame({ ...entry, address, priceSwarm: 9, html: '<p>two</p>' })).rejects.toThrow('Not now.');
  expect(await getOwnGame(address, ME)).toMatchObject({ html: '<p>one</p>', priceSwarm: 4 });
});

it('takes no name that is in use or that the author gave up', async () => {
  m.sites.set(`bee-game~${'b'.repeat(16)}`, {});
  m.removed.add(`bee-game-2~${ME}`);
  expect(await publishGame(entry)).toBe(`bee-game-3~${ME}`);
});

it('is for members, and never sells a page everybody can open', async () => {
  m.me = { id: ME, _guest: true };
  await expect(publishGame(entry)).rejects.toThrow(/account/);
  const page = `page~${ME}`;
  expect(entryProblem({ title: 'T', blurb: '', cover: '', page, priceSwarm: 1 })).toMatch(/only be a free game/);
  expect(entryProblem({ title: 'T', blurb: '', cover: '', page })).toBeNull();
  expect(entryProblem({ ...entry, cash: { price: '4.99', url: 'http://x.example' } })).toMatch(/https/);
  expect(entryProblem({ ...entry, priceSwarm: Number('ten') })).toMatch(/0\.01/);
});
