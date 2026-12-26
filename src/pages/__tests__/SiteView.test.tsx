import { act, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SwarmSite } from '@/lib/sites/siteStore';
import type { LoadResult } from '@/lib/sites/siteSync';

const store = vi.hoisted(() => ({ listeners: new Set<() => void>(), held: null as unknown, blocks: new Set<string>(), load: vi.fn(), spread: { here: 'newest', holders: 0, peers: 0 } }));

vi.mock('@/components/TopNavigationBar', () => ({ TopNavigationBar: () => null }));
vi.mock('@/lib/auth', () => ({ getCurrentUser: () => ({ id: 'a'.repeat(16) }) }));
vi.mock('@/lib/sites/siteBlocks', () => ({ blockOn: ({ authorId }: { authorId: string }) => (store.blocks.has(authorId) ? 'author' : null) }));
vi.mock('@/lib/sites/siteSync', () => ({
  loadSite: store.load,
  siteSpread: () => store.spread,
  subscribeSiteSpread: (fn: () => void) => { store.listeners.add(fn); return () => { store.listeners.delete(fn); }; },
}));
vi.mock('@/lib/sites/siteStore', () => ({
  findSites: async () => (store.held ? [store.held] : []),
  getSite: async () => store.held,
  isPinned: () => false,
  unblock: (id: string) => { store.blocks.delete(id); for (const fn of [...store.listeners]) fn(); return { ok: true }; },
  subscribeSites: (fn: () => void) => { store.listeners.add(fn); return () => { store.listeners.delete(fn); }; },
}));

import SiteView from '../SiteView';

const site = (version: number, authorId = 'a'.repeat(16)) => ({
  address: `garden~${authorId}`, name: 'garden', authorId, authorName: 'Alice', version, updatedAt: 1,
  head: { proof: { signature: `signed-${version}` } },
  content: { title: `Garden ${version}`, html: `<p>Edition ${version}</p>`, css: '', js: '' },
}) as SwarmSite;
const notify = () => act(async () => { for (const fn of [...store.listeners]) fn(); });
const Where = () => <output data-testid="where">{useLocation().pathname}</output>;
const visit = (address: string) => render(
  <MemoryRouter initialEntries={[`/sites/${address}`]}>
    <Where />
    <Routes><Route path="/sites/:address" element={<SiteView />} /></Routes>
  </MemoryRouter>,
);

beforeEach(() => { store.listeners.clear(); store.held = null; store.blocks.clear(); store.load.mockReset(); store.spread = { here: 'newest', holders: 0, peers: 0 }; });

describe('SiteView', () => {
  it('opens by itself once the site turns up, even though opening it changes the store', async () => {
    store.load.mockResolvedValue({ status: 'missing' } satisfies LoadResult);
    visit('garden');
    await screen.findByText(/Nobody online has this site/);

    store.held = site(1);
    store.load.mockImplementation(async () => {
      for (const fn of [...store.listeners]) fn();
      await Promise.resolve();
      return { status: 'ok', site: site(1), offline: false };
    });
    await notify();
    expect((await screen.findByRole('heading', { name: 'Garden 1' }))).toBeInTheDocument();
    expect(screen.getByTestId('where')).toHaveTextContent(`/sites/garden~${'a'.repeat(16)}`);
    expect(screen.getByRole('link', { name: 'Edit' })).toHaveAttribute('href', `/sites/edit/garden~${'a'.repeat(16)}`);
    // Writing the address out in full is not another visit.
    expect(store.load).toHaveBeenCalledTimes(2);
  });

  it('offers a newer version instead of swapping the page', async () => {
    store.held = site(1, 'b'.repeat(16));
    store.load.mockResolvedValue({ status: 'ok', site: store.held as SwarmSite, offline: true } satisfies LoadResult);
    visit(`garden~${'b'.repeat(16)}`);
    expect(await screen.findByText('Saved copy')).toBeInTheDocument();
    store.spread = { here: 'newest', holders: 2, peers: 3 };
    await notify();
    expect(screen.getByText('On 2 connected peers')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Edit' })).toBeNull();

    store.held = site(2, 'b'.repeat(16));
    await notify();
    await screen.findByRole('button', { name: 'Show new version' });
    expect(screen.getByRole('heading', { name: 'Garden 1' })).toBeInTheDocument();
    store.load.mockResolvedValue({ status: 'ok', site: store.held as SwarmSite, offline: false } satisfies LoadResult);
    await act(async () => { screen.getByRole('button', { name: 'Show new version' }).click(); });
    expect(await screen.findByRole('heading', { name: 'Garden 2' })).toBeInTheDocument();
  });

  it("moves its author's own view on to the version they just published", async () => {
    store.held = site(1);
    store.load.mockResolvedValue({ status: 'ok', site: site(1), offline: false } satisfies LoadResult);
    visit(`garden~${'a'.repeat(16)}`);
    await screen.findByRole('heading', { name: 'Garden 1' });
    store.held = site(2);
    store.load.mockResolvedValue({ status: 'ok', site: site(2), offline: false } satisfies LoadResult);
    await notify();
    expect(await screen.findByRole('heading', { name: 'Garden 2' })).toBeInTheDocument();
  });

  it('offers a version that came in while the page was still being opened', async () => {
    store.held = site(2, 'b'.repeat(16));
    store.load.mockResolvedValue({ status: 'ok', site: site(1, 'b'.repeat(16)), offline: false } satisfies LoadResult);
    visit(`garden~${'b'.repeat(16)}`);
    expect(await screen.findByRole('button', { name: 'Show new version' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Garden 1' })).toBeInTheDocument();
  });

  it('closes a site that is taken down while it is open, and opens it again if it comes back', async () => {
    store.held = site(1);
    store.load.mockResolvedValue({ status: 'ok', site: site(1), offline: false } satisfies LoadResult);
    visit(`garden~${'a'.repeat(16)}`);
    expect(await screen.findByTitle('Garden 1')).toBeInTheDocument();
    store.held = null;
    await notify();
    expect(await screen.findByText('This site was taken down')).toBeInTheDocument();
    expect(screen.queryByTitle('Garden 1')).toBeNull();

    store.held = site(2);
    store.load.mockResolvedValue({ status: 'ok', site: site(2), offline: false } satisfies LoadResult);
    await notify();
    expect(await screen.findByTitle('Garden 2')).toBeInTheDocument();
  });

  it('closes a site whose author is blocked while it is open, and opens it again once unblocked', async () => {
    const author = 'b'.repeat(16);
    store.held = site(1, author);
    store.load.mockResolvedValue({ status: 'ok', site: site(1, author), offline: false } satisfies LoadResult);
    visit(`garden~${author}`);
    await screen.findByTitle('Garden 1');
    store.held = null;
    store.blocks.add(author);
    await notify();
    expect(await screen.findByRole('heading', { name: 'You blocked this author' })).toBeInTheDocument();
    expect(screen.queryByTitle('Garden 1')).toBeNull();
    store.held = site(1, author);
    await act(async () => { screen.getByRole('button', { name: 'Unblock' }).click(); });
    expect(await screen.findByTitle('Garden 1')).toBeInTheDocument();
  });

  it('asks which site a shared short name means', async () => {
    const choice = (id: string, title: string) => ({ ...site(1, id), title });
    store.load.mockResolvedValue({ status: 'choose', sites: [choice('b'.repeat(16), 'Bees'), choice('c'.repeat(16), 'Cats')] });
    visit('garden');
    expect(await screen.findByRole('link', { name: /Bees/ })).toHaveAttribute('href', `/sites/garden~${'b'.repeat(16)}`);
    expect(screen.getByRole('link', { name: /Cats/ })).toBeInTheDocument();
  });
});
