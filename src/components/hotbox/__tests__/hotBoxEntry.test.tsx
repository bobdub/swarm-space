import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { listShares } from '@/lib/hotbox/hotboxStore';
import { deleteDraft, getDraft, listDrafts, saveDraft } from '@/lib/sites/siteDrafts';
import SiteEditor from '@/pages/SiteEditor';
import Sites from '@/pages/Sites';

// The ways in to HotBox Share, through the real pages and the real draft storage.
const session = vi.hoisted(() => ({ user: null as { id: string; isGuest?: boolean } | null }));
vi.mock('@/lib/auth', () => ({ getCurrentUser: () => session.user }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: session.user, isLoading: false }) }));
vi.mock('@/contexts/P2PContext', () => ({ useP2PContext: () => ({ isEnabled: true, isConnecting: false, enable: async () => {} }) }));
vi.mock('@/lib/p2p/nodeIdentity', () => ({ loadOrCreateNodeId: () => 'peer-owner' }));
vi.mock('@/components/TopNavigationBar', () => ({ TopNavigationBar: () => null }));
vi.mock('@/components/sites/SiteStatus', () => ({ SiteStatus: () => null }));
vi.mock('@/components/sites/SiteFrame', () => ({ SiteFrame: () => null }));
vi.mock('@/lib/sites/siteStore', async (original) => ({
  ...(await original<typeof import('@/lib/sites/siteStore')>()),
  listKnownSites: async () => [],
  listMySites: async () => [],
  listSites: async () => [],
  listPinned: async () => [],
  subscribeSites: () => () => {},
}));

const ann = '0123456789abcdef';
const open = (at: string) => render(
  <MemoryRouter initialEntries={[at]}>
    <Routes>
      <Route path="/sites" element={<Sites />} />
      <Route path="/sites/edit" element={<SiteEditor />} />
    </Routes>
  </MemoryRouter>,
);

beforeEach(() => { session.user = { id: ann }; });
afterEach(async () => {
  cleanup();
  for (const { id } of await listDrafts(ann)) await deleteDraft(ann, id);
});

it('invites a bot to a new page nobody has written in yet, and the page can be deleted again', async () => {
  open('/sites');
  fireEvent.click(await screen.findByRole('link', { name: 'Create Page' }));
  fireEvent.click(await screen.findByRole('button', { name: 'HotBox Share' }));
  expect(await listDrafts(ann)).toEqual([]);
  fireEvent.click(screen.getByRole('button', { name: 'Create and copy invite' }));
  await screen.findByText('Waiting for a bot');
  const [share] = await listShares();
  expect(await getDraft(ann, share.draftId)).toMatchObject({ content: { title: '', html: '' }, changed: false });

  fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
  fireEvent.click(await screen.findByRole('button', { name: 'Delete draft' }));
  fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
  await waitFor(async () => expect(await listShares()).toEqual([]));
});

it('never puts the open page back over a bot save when another invite is made', async () => {
  const draft = { id: crypto.randomUUID(), name: 'cats', content: { title: 'Cats', html: '<p>mine</p>', css: '', js: '' }, updatedAt: 1, changed: false };
  await saveDraft(ann, draft);
  open('/sites/edit');
  fireEvent.click(await screen.findByRole('button', { name: 'HotBox Share' }));
  await saveDraft(ann, { ...draft, content: { ...draft.content, html: '<p>bot</p>' } });
  fireEvent.click(screen.getByRole('button', { name: 'Create and copy invite' }));
  await screen.findByText('Waiting for a bot');
  expect((await getDraft(ann, draft.id))?.content.html).toBe('<p>bot</p>');
});

it('tells a member on the Sites page how to invite a bot, before there is any share', async () => {
  open('/sites');
  const section = await screen.findByRole('region', { name: 'HotBox Shares' });
  expect(within(section).getByRole('link', { name: 'open the page in the editor' })).toHaveAttribute('href', '/sites/edit');
});

it('offers guests no share, which needs an account', async () => {
  session.user = null;
  open('/sites');
  await screen.findByText(/haven't published a site/);
  expect(screen.queryByRole('region', { name: 'HotBox Shares' })).toBeNull();
  cleanup();
  open('/sites/edit?new');
  await screen.findByRole('link', { name: 'Create an account to publish' });
  expect(screen.queryByRole('button', { name: 'HotBox Share' })).toBeNull();
});
