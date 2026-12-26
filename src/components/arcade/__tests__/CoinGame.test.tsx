import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

type Frame = { hosted?: { onInput(said: string): void }; onClosed?: () => void };
const m = vi.hoisted(() => ({ guest: false, coins: 0, slot: undefined as Promise<void> | undefined, tell: () => {}, frame: null as unknown, saveBest: vi.fn(async () => {}), buy: vi.fn(async () => {}) }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'ann' } }) }));
vi.mock('@/lib/preview/guestAccess', () => ({ canUseMemberFeatures: () => !m.guest, guestSignupHref: () => '/auth' }));
vi.mock('@/lib/arcade/arcadeStore', () => ({
  getPlayer: async () => ({ owner: 'ann', coins: m.coins, best: { x: 90 } }), saveBest: m.saveBest, subscribeArcade: (fn: () => void) => { m.tell = fn; return () => {}; },
}));
vi.mock('@/lib/arcade/coins', () => ({
  COIN_PACKS: [1, 5], coinWord: (n: number) => `${n} coins`, coinsPrice: async (n: number) => ({ swarm: n / 10, credits: n * 10 }),
  buyCoins: m.buy, insertCoin: async () => { if (!m.coins) return null; m.coins--; m.tell(); await m.slot; return async () => { m.coins++; }; },
}));
vi.mock('@/components/sites/SiteFrame', () => ({ SiteFrame: (props: Frame & { document: string }) => { m.frame = props; return <p>{props.document}</p>; } }));
const { CoinGame } = await import('../CoinGame');

const load = vi.fn(async () => 'the game');
const show = async () => {
  render(<CoinGame game={{ id: 'x', title: 'X', blurb: '', cover: '', machine: 'bee', load }} />);
  if (!m.guest) await screen.findByText(m.coins ? /You have/ : /no coins/);
};
const button = (name: RegExp) => screen.getByRole<HTMLButtonElement>('button', { name });
const press = (name: RegExp) => act(async () => { fireEvent.click(button(name)); });
const says = (said: unknown) => act(async () => { (m.frame as Frame).hosted!.onInput(JSON.stringify(said)); });
beforeEach(() => { m.guest = false; m.coins = 0; vi.clearAllMocks(); });
afterEach(cleanup);

it('takes a coin for every game', async () => {
  m.coins = 2;
  await show();
  await press(/Insert 1 coin/);
  expect(screen.getByText('the game')).toBeTruthy();
  expect(m.coins).toBe(1);
  await says({ over: true, score: 120 });
  expect(screen.getByText(/your best yet/)).toBeTruthy();
  expect(m.saveBest).toHaveBeenCalledWith('ann', 'x', 120);
  await press(/Play again for 1 coin/);
  expect(m.coins).toBe(0);
  expect(screen.queryByText(/Game over/)).toBeNull();
  await act(async () => { (m.frame as Frame).onClosed!(); });
  // Android's own button to open the page is gone with it.
  expect(screen.queryByText('the game')).toBeNull();
  expect(screen.getByText(/Game over/)).toBeTruthy();
  expect(button(/Play again for 1 coin/).disabled).toBe(true);
});

it('sells coins to whoever has none', async () => {
  await show();
  expect(button(/Insert 1 coin/).disabled).toBe(true);
  await press(/Pay 50 Credits/);
  expect(m.buy).toHaveBeenLastCalledWith(5, 'CREDITS', { swarm: 0.5, credits: 50 });
  await press(/^1 coins$/);
  m.buy.mockRejectedValueOnce(new Error('You are offline.'));
  await press(/Pay 0.1 SWARM/);
  expect(screen.getByRole('alert').textContent).toBe('You are offline.');
});

it('keeps the coin when the game can’t be loaded, and believes no made-up score', async () => {
  m.coins = 1;
  load.mockRejectedValueOnce(new Error('network'));
  await show();
  await press(/Insert 1 coin/);
  expect(screen.getByRole('alert').textContent).toMatch(/still yours/);
  expect(m.coins).toBe(1);
  await press(/Insert 1 coin/);
  for (const said of [{ over: true, score: 'lots' }, { score: 5 }, null]) await says(said);
  expect(screen.queryByText(/Game over/)).toBeNull();
  expect(m.saveBest).not.toHaveBeenCalled();
});

it('costs nothing to walk away before the game has started', async () => {
  m.coins = 1;
  let loaded!: (html: string) => void;
  load.mockImplementationOnce(() => new Promise((done) => { loaded = done; }));
  await show();
  await press(/Insert 1 coin/);
  cleanup();
  await act(async () => loaded('late'));
  expect(m.coins).toBe(1);
  // Or while the coin is on its way in.
  let taken!: () => void;
  m.slot = new Promise((done) => { taken = done; });
  await show();
  await press(/Insert 1 coin/);
  expect(m.coins).toBe(0);
  cleanup();
  await act(async () => taken());
  m.slot = undefined;
  expect(m.coins).toBe(1);
});

it('asks a guest to sign in', async () => {
  m.guest = true;
  await show();
  expect(screen.queryByRole('button')).toBeNull();
  expect(screen.getByRole('link').getAttribute('href')).toBe('/auth');
});
