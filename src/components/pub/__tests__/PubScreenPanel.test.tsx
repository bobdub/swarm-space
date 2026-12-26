import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  me: { id: 'bo' } as { id: string; _guest?: boolean }, holder: null as { ownerId: string; name: string; from: number; until: number } | null, reserve: vi.fn(async () => {}),
}));
const noop = () => {};
vi.mock('@/lib/auth', () => ({ getCurrentUser: () => m.me }));
vi.mock('@/lib/pub/screenReservations', () => ({
  QUARTER_PACKS: [1, 2, 3, 4], useScreenHolder: () => m.holder, waitingSlot: () => null, reserveProblem: () => null, minutesLeft: () => '12 minutes',
  reservationPrice: async (n: number) => ({ swarm: n * 5, credits: n * 1000 }),
}));
vi.mock('@/lib/pub/pubScreenStore', () => ({
  usePubScreen: () => ({ videoId: 'aqz-KE-bpKQ', playing: true, positionSec: 0, anchorMs: 0, byName: 'Ann' }), screenPosition: () => 5, reservePubScreen: m.reserve,
  parseVideoInput: noop, replayPubScreen: noop, seekPubScreen: noop, setPubScreenPlaying: noop, showOnPubScreen: noop, turnOffPubScreen: noop,
}));
const { PubScreenPanel } = await import('../PubScreenPanel');

const show = () => act(async () => { render(<PubScreenPanel username="Bo" onClose={noop} />); });
const press = (name: string) => act(async () => { fireEvent.click(screen.getByRole('button', { name })); });
beforeEach(() => { m.me = { id: 'bo' }; m.holder = null; vi.clearAllMocks(); });
afterEach(cleanup);

it('sells the screen by the quarter of an hour, and says why a payment failed', async () => {
  await show();
  await press('5 SWARM');
  expect(m.reserve).toHaveBeenLastCalledWith(1, 'SWARM', { swarm: 5, credits: 1000 }, 'Bo');
  await press('30 min');
  m.reserve.mockRejectedValueOnce(new Error('Insufficient credits.'));
  await press('2,000 Credits');
  expect(m.reserve).toHaveBeenLastCalledWith(2, 'CREDITS', { swarm: 10, credits: 2000 }, 'Bo');
  expect(screen.getByRole('alert').textContent).toBe('Insufficient credits.');
});

it('leaves others only their own sound and view while it is reserved', async () => {
  m.holder = { ownerId: 'ann', name: 'Ann', from: 0, until: 1 };
  await show();
  expect(screen.getByRole('status').textContent).toBe('Reserved by Ann for 12 minutes');
  for (const name of ['Put it on', 'Turn off', 'Pause for everyone', '5 SWARM']) expect(screen.queryByRole('button', { name })).toBeNull();
  expect(screen.getByRole('button', { name: 'Mute for you' })).toBeTruthy();
});

it('keeps the remote with the holder, who can add time', async () => {
  m.holder = { ownerId: 'bo', name: 'Bo', from: 0, until: 1 };
  await show();
  expect(screen.getByRole('button', { name: 'Turn off' })).toBeTruthy();
  expect(screen.getByText('Add more time')).toBeTruthy();
});

it('asks a guest to sign in', async () => {
  m.me = { id: 'guest', _guest: true };
  await show();
  expect(screen.getByRole('link', { name: 'Sign up or sign in' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: '5 SWARM' })).toBeNull();
});
