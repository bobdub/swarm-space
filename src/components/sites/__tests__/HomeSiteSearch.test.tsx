import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ search: vi.fn(), known: [] as unknown[], listeners: new Set<() => void>() }));
vi.mock('@/components/sites/SiteStatus', () => ({ SiteStatus: () => null }));
vi.mock('@/lib/sites/siteSearch', () => ({ searchSites: mocks.search }));
vi.mock('@/lib/sites/siteStore', () => ({
  listKnownSites: async () => mocks.known,
  subscribeSites: (fn: () => void) => { mocks.listeners.add(fn); return () => { mocks.listeners.delete(fn); }; },
}));

import HomeSiteSearch from '../HomeSiteSearch';

const site = (name: string) => ({ address: `${name}~a`, name, title: `<i>${name}</i>`, authorName: 'Alice', description: '' });
const Where = () => {
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  return <button data-testid="where" onClick={() => navigate(-1)}>{pathname + search}</button>;
};
const open = () => render(<MemoryRouter initialEntries={['/explore?tab=x']}><Where /><HomeSiteSearch /></MemoryRouter>);

beforeEach(() => { mocks.search.mockReset(); mocks.known = []; mocks.listeners.clear(); });

it('shows the newest sites as peers bring them, as plain text', async () => {
  open();
  await act(async () => {});
  expect(screen.queryByText('Newest sites')).toBeNull();
  mocks.known = ['a1', 'b1', 'c1', 'd1', 'e1'].map(site);
  act(() => { for (const fn of [...mocks.listeners]) fn(); });
  expect(await screen.findByText('<i>a1</i>')).toBeInTheDocument();
  expect(screen.getByText('<i>d1</i>')).toBeInTheDocument();
  expect(screen.queryByText('<i>e1</i>')).toBeNull();
});

it('searches in place, keeps the words out of the address, and goes back to the list', async () => {
  mocks.known = [site('a1')];
  mocks.search.mockResolvedValue([site('roses')]);
  open();
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: ' red ' } });
  fireEvent.keyDown(screen.getByRole('searchbox'), { key: 'Enter' });
  expect(await screen.findByRole('link', { name: /roses/ })).toHaveAttribute('href', '/sites/roses~a');
  expect(mocks.search).toHaveBeenCalledWith('red');
  expect(screen.getByTestId('where')).toHaveTextContent('/explore?tab=x');
  expect(screen.getByRole('searchbox')).toHaveValue('red');
  fireEvent.click(screen.getByTestId('where'));
  expect(await screen.findByText('Newest sites')).toBeInTheDocument();
  expect(screen.getByRole('searchbox')).toHaveValue('');
});
