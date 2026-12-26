import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import type { ArcadeGame } from '@/lib/arcade/gameListing';

const m = vi.hoisted(() => ({ game: null as unknown, copy: undefined as unknown, receipts: [] as unknown[] }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'b'.repeat(16) } }) }));
vi.mock('@/lib/arcade/arcadeGames', () => ({ useArcadeGames: () => [m.game] }));
vi.mock('@/lib/arcade/arcadeMesh', () => ({ arcadeMesh: vi.fn(), dialHost: vi.fn() }));
vi.mock('@/lib/arcade/arcadeSales', () => ({ hasPaid: async () => false, payForGame: vi.fn(), readCode: vi.fn() }));
vi.mock('@/lib/arcade/arcadeStore', () => ({
  getOwnGame: async () => undefined, getCopy: async () => m.copy, listReceipts: async () => m.receipts, saveReceipt: vi.fn(), dropReceipt: vi.fn(), subscribeArcade: () => () => {},
}));
const { GameDetails } = await import('../GameDetails');

const author = 'a'.repeat(16);
const game: ArcadeGame = {
  address: `bees~${author}`, authorId: author, authorName: 'Bob', title: 'Bees', cover: '', blurb: '', updatedAt: 1,
  copy: { hash: 'c'.repeat(64), size: 1, host: 'peer-host' }, priceSwarm: 5,
};
const show = async (copy: unknown) => {
  m.game = game;
  m.copy = copy;
  render(<MemoryRouter><GameDetails address={game.address} onBack={() => {}} /></MemoryRouter>);
  await screen.findByRole('heading', { name: 'Bees' });
  if (copy) await screen.findByRole('button', { name: 'Play' });
};
const button = (name: RegExp) => screen.queryByRole('button', { name });
afterEach(() => { cleanup(); m.receipts = []; });

it('sells a game to somebody who doesn’t have it', async () => {
  await show(undefined);
  expect(await screen.findByRole('button', { name: /Buy for 5 SWARM/ })).toBeTruthy();
  expect(button(/^Play$/)).toBeNull();
});

it('lets somebody with an old free copy play it, and buy the version that is for sale', async () => {
  await show({ html: 'old', hash: 'd'.repeat(64), owner: null });
  expect(button(/Buy for 5 SWARM/)).toBeTruthy();
  expect(button(/Get the new version/)).toBeNull();
});

it('gives a buyer the new version without buying it again', async () => {
  await show({ html: 'old', hash: 'd'.repeat(64), owner: 'b'.repeat(16) });
  expect(button(/Get the new version/)).toBeTruthy();
  expect(button(/Buy for/)).toBeNull();
});

it('offers a game bought on another device, or with a code, as one that is owned', async () => {
  m.receipts = [{ game, sure: true }];
  await show(undefined);
  expect(await screen.findByRole('button', { name: 'Get your copy' })).toBeTruthy();
  expect(button(/Buy for/)).toBeNull();
});

it('still sells a game whose sale never went through', async () => {
  m.receipts = [{ game }];
  await show(undefined);
  expect(await screen.findByRole('button', { name: /Buy for 5 SWARM/ })).toBeTruthy();
  expect(button(/Get your copy/)).toBeNull();
});
