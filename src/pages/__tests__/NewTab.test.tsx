import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  search: vi.fn(), device: vi.fn(), user: null as { id: string } | null, known: [] as unknown[], listeners: new Set<() => void>(),
}));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: mocks.user, isLoading: false }) }));
vi.mock('@/components/P2PStatusIndicator', () => ({ P2PStatusIndicator: () => null }));
vi.mock('@/components/sites/SiteStatus', () => ({ SiteStatus: () => null }));
vi.mock('@/lib/newTabSearch', () => ({ searchDevice: mocks.device }));
vi.mock('@/lib/sites/siteSearch', () => ({ searchSites: mocks.search }));
vi.mock('@/lib/sites/siteStore', () => ({
  listKnownSites: async () => mocks.known,
  subscribeSites: (fn: () => void) => { mocks.listeners.add(fn); return () => { mocks.listeners.delete(fn); }; },
}));

import NewTab from '../NewTab';

const site = (name: string) => ({ address: `${name}~a`, name, title: `<i>${name}</i>`, authorName: 'Alice', description: '' });
const Where = () => {
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  return (
    <>
      <button data-testid="where" onClick={() => navigate(-1)}>{pathname + search}</button>
      <button data-testid="plus" onClick={() => navigate('/new-tab', { replace: true })}>+</button>
    </>
  );
};
const open = () => render(<MemoryRouter initialEntries={['/new-tab']}><Where /><NewTab /></MemoryRouter>);
const box = () => screen.getByRole('searchbox');
const searchFor = (words: string) => {
  fireEvent.change(box(), { target: { value: words } });
  fireEvent.click(screen.getByRole('button', { name: 'Search' }));
};

beforeEach(() => {
  mocks.search.mockReset().mockResolvedValue([site('roses')]);
  mocks.device.mockReset().mockResolvedValue([]);
  mocks.user = { id: 'me' };
  mocks.known = [];
  mocks.listeners.clear();
});

it('shows the ten newest pages as peers bring them, as plain text, and a way to make one', async () => {
  open();
  expect(await screen.findByText(/No pages here yet/)).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Create Page' })).toHaveAttribute('href', '/sites/edit?new');
  mocks.known = Array.from({ length: 11 }, (_, i) => site(`p${i + 1}`));
  act(() => { for (const fn of [...mocks.listeners]) fn(); });
  expect(await screen.findByText('<i>p1</i>')).toBeInTheDocument();
  expect(screen.getByText('<i>p10</i>')).toBeInTheDocument();
  expect(screen.queryByText('<i>p11</i>')).toBeNull();
});

it('puts results in place of the newest pages, and brings them back when the box is cleared', async () => {
  mocks.known = [site('a1')];
  mocks.device.mockResolvedValue([{ heading: 'Projects', items: [{ id: 'x', path: '/projects/x', title: 'Rose club', text: '' }] }]);
  open();
  expect(await screen.findByText('<i>a1</i>')).toBeInTheDocument();
  searchFor(' red ');
  expect(await screen.findByRole('link', { name: /roses/ })).toHaveAttribute('href', '/sites/roses~a');
  expect(await screen.findByRole('link', { name: 'Rose club' })).toHaveAttribute('href', '/projects/x');
  expect(mocks.search).toHaveBeenCalledWith('red');
  expect(screen.queryByText('Newest pages')).toBeNull();
  expect(screen.getByTestId('where')).toHaveTextContent('/new-tab');
  fireEvent.change(box(), { target: { value: '' } });
  expect(await screen.findByText('<i>a1</i>')).toBeInTheDocument();
  expect(screen.queryByText('Rose club')).toBeNull();
});

it('starts afresh when + is pressed on it, and goes back to the list with Back', async () => {
  open();
  searchFor('red');
  await screen.findByRole('link', { name: /roses/ });
  fireEvent.click(screen.getByTestId('where'));
  expect(await screen.findByText('Newest pages')).toBeInTheDocument();
  expect(box()).toHaveValue('');
  fireEvent.change(box(), { target: { value: 'half typed' } });
  fireEvent.click(screen.getByTestId('plus'));
  expect(box()).toHaveValue('');
});

it('brings an open search up to date when posts arrive or are taken away', async () => {
  open();
  searchFor('red');
  await screen.findByRole('link', { name: /roses/ });
  mocks.device.mockResolvedValue([{ heading: 'Posts', items: [{ id: 'x', path: '/posts/x', title: 'Post by Dana', text: '' }] }]);
  act(() => { window.dispatchEvent(new CustomEvent('p2p-posts-updated')); });
  expect(await screen.findByRole('link', { name: 'Post by Dana' })).toBeInTheDocument();
  mocks.device.mockResolvedValue([]);
  act(() => { window.dispatchEvent(new CustomEvent('p2p-posts-updated')); });
  await waitFor(() => expect(screen.queryByText('Post by Dana')).toBeNull());
});

it('searches only sites for somebody signed out, and says so', async () => {
  mocks.user = null;
  open();
  searchFor('red');
  expect(await screen.findByRole('link', { name: /roses/ })).toBeInTheDocument();
  expect(screen.getByText(/to search projects, creator tokens and posts too/)).toBeInTheDocument();
  expect(mocks.device).not.toHaveBeenCalled();
});

it('leads to the ordinary web, for the words typed or none', async () => {
  open();
  const out = () => screen.getByRole('link', { name: /web|Go to/ });
  expect(out()).toHaveAttribute('href', 'https://duckduckgo.com/');
  expect(out()).toHaveAttribute('target', '_blank');
  fireEvent.change(box(), { target: { value: 'red roses' } });
  expect(out()).toHaveTextContent('Search the web for “red roses”');
  expect(out()).toHaveAttribute('href', 'https://duckduckgo.com/?q=red%20roses');
  expect(await screen.findByText(/No pages here yet/)).toBeInTheDocument();
});

it('opens a typed web address outside, and a SWARM link here', async () => {
  const outside = vi.spyOn(window, 'open').mockReturnValue(null);
  open();
  await screen.findByText(/No pages here yet/);
  searchFor('duckduckgo.com');
  expect(outside).toHaveBeenCalledWith('https://duckduckgo.com/', '_blank', 'noopener,noreferrer');
  expect(screen.getByRole('link', { name: 'Go to duckduckgo.com' })).toHaveAttribute('href', 'https://duckduckgo.com/');
  expect(mocks.search).not.toHaveBeenCalled();
  outside.mockClear();
  searchFor('https://swarm-space.lovable.app/wallet');
  expect(screen.getByTestId('where')).toHaveTextContent('/wallet');
  searchFor('swarm://home/connect#peer-friend');
  expect(screen.getByTestId('where')).toHaveTextContent('/connect');
  expect(outside).not.toHaveBeenCalled();
  outside.mockRestore();
});
