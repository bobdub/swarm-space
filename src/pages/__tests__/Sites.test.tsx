import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ search: vi.fn(), listeners: new Set<() => void>() }));
vi.mock('@/components/TopNavigationBar', () => ({ TopNavigationBar: () => null }));
vi.mock('@/components/hotbox/ActiveHotBoxShares', () => ({ ActiveHotBoxShares: () => null }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: null }) }));
vi.mock('@/lib/sites/siteSearch', () => ({ searchSites: mocks.search }));
vi.mock('@/lib/sites/siteStore', () => ({
  listMySites: async () => [],
  listSites: async () => [],
  subscribeSites: (fn: () => void) => { mocks.listeners.add(fn); return () => { mocks.listeners.delete(fn); }; },
}));

vi.mock('@/components/sites/SiteStatus', () => ({ SiteStatus: () => null }));

import Sites from '../Sites';

const Where = () => { const { pathname, search } = useLocation(); return <output data-testid="where">{pathname + search}</output>; };
const open = (at: string) => render(<MemoryRouter initialEntries={[at]}><Where /><Sites /></MemoryRouter>);
const garden = { address: 'garden~a', name: 'garden', title: 'Garden', authorName: 'Alice', description: '<b>Roses</b>' };

beforeEach(() => { mocks.search.mockReset(); mocks.listeners.clear(); });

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
