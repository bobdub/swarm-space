import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ search: vi.fn(), unblock: vi.fn(() => ({ ok: true })), pinned: [] as unknown[], blocks: [] as unknown[], listeners: new Set<() => void>() }));
vi.mock('@/components/TopNavigationBar', () => ({ TopNavigationBar: () => null }));
vi.mock('@/components/hotbox/ActiveHotBoxShares', () => ({ ActiveHotBoxShares: () => null }));
vi.mock('@/lib/auth', () => ({ getCurrentUser: () => null }));
vi.mock('@/lib/sites/siteBlocks', () => ({ listBlocks: () => mocks.blocks }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: null }) }));
vi.mock('@/lib/sites/siteSearch', () => ({ searchSites: mocks.search }));
vi.mock('@/lib/sites/siteStore', () => ({
  listMySites: async () => [],
  listSites: async () => [],
  listPinned: async () => mocks.pinned,
  isPinned: () => false,
  unblock: mocks.unblock,
  subscribeSites: (fn: () => void) => { mocks.listeners.add(fn); return () => { mocks.listeners.delete(fn); }; },
}));

vi.mock('@/components/sites/SiteStatus', () => ({ SiteStatus: () => null }));

import Sites from '../Sites';

const Where = () => { const { pathname, search } = useLocation(); return <output data-testid="where">{pathname + search}</output>; };
const open = (at: string) => render(<MemoryRouter initialEntries={[at]}><Where /><Sites /></MemoryRouter>);
const garden = { address: 'garden~a', name: 'garden', title: 'Garden', authorName: 'Alice', description: '<b>Roses</b>' };

beforeEach(() => { mocks.search.mockReset(); mocks.listeners.clear(); mocks.pinned = []; mocks.blocks = []; });

it('has the search first and Create New Page below it', async () => {
  open('/sites');
  const box = screen.getByRole('searchbox');
  const create = screen.getByRole('heading', { name: 'Create New Page' });
  expect(box.compareDocumentPosition(create) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Create page' })).toHaveAttribute('href', '/sites/edit?new');
  expect(await screen.findByText(/haven't published a site/)).toBeInTheDocument();
  expect(mocks.search).not.toHaveBeenCalled();
});

it('searches on Enter and shows what a site says as plain text', async () => {
  mocks.search.mockResolvedValue([garden]);
  open('/sites');
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: ' red roses ' } });
  fireEvent.keyDown(screen.getByRole('searchbox'), { key: 'Enter' });
  expect(await screen.findByRole('link', { name: /Garden/ })).toHaveAttribute('href', '/sites/garden~a');
  expect(screen.getByText('<b>Roses</b>')).toBeInTheDocument();
  expect(screen.getByTestId('where')).toHaveTextContent('/sites?q=red+roses');
  expect(mocks.search).toHaveBeenCalledWith('red roses');
});

it('adds sites that arrive later to an open search', async () => {
  mocks.search.mockResolvedValue([]);
  open('/sites?q=garden');
  expect(await screen.findByText(/No sites match/)).toBeInTheDocument();
  mocks.search.mockResolvedValue([garden]);
  act(() => { for (const fn of [...mocks.listeners]) fn(); });
  expect(await screen.findByRole('link', { name: /Garden/ })).toBeInTheDocument();
});

it('lists what is pinned and what is blocked, and lifts a block', async () => {
  mocks.pinned = [{ ...garden, authorId: 'a', version: 1, updatedAt: 1, pinned: true }];
  mocks.blocks = [{ kind: 'author', id: 'bbbb', label: 'Mallory', at: 1 }];
  open('/sites');
  const pinned = await screen.findByRole('region', { name: 'Pinned' });
  expect(within(pinned).getByRole('link', { name: /Garden/ })).toHaveAttribute('href', '/sites/garden~a');
  expect(within(screen.getByRole('region', { name: 'Blocked' })).getByText('All sites by Mallory')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Unblock Mallory' }));
  expect(mocks.unblock).toHaveBeenCalledWith('bbbb');
});
