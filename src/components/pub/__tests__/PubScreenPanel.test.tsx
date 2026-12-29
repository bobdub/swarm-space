import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  me: { id: 'bo' } as { id: string; _guest?: boolean }, holder: null as { ownerId: string; name: string; from: number; until: number } | null, reserve: vi.fn(async () => {}),
  coming: [] as Array<{ ownerId: string; name: string; from: number; until: number }>,
}));
const noop = () => {};
vi.mock('@/lib/auth', () => ({ getCurrentUser: () => m.me }));
vi.mock('@/lib/pub/screenReservations', () => ({
  QUARTER_PACKS: [1, 2, 3, 4], useScreenHolder: () => m.holder, waitingSlot: (id?: string) => m.coming.find((x) => x.ownerId === id) ?? null, comingSlots: () => m.coming, nextSpot: () => m.coming.at(-1)?.until ?? m.holder?.until ?? 0, reserveProblem: () => null, minutesLeft: () => '12 minutes',
  reservationPrice: async (n: number) => ({ swarm: n * 5, credits: n * 1000 }),
}));
vi.mock('@/lib/pub/pubScreenStore', () => ({
  usePubScreen: () => ({ videoId: 'aqz-KE-bpKQ', playing: true, positionSec: 0, anchorMs: 0, byName: 'Ann' }), screenPosition: () => 5, reservePubScreen: m.reserve,
  parseVideoInput: noop, replayPubScreen: noop, seekPubScreen: noop, setPubScreenPlaying: noop, showOnPubScreen: noop, turnOffPubScreen: noop,
}));
const { PubScreenPanel } = await import('../PubScreenPanel');
const { getBuilderRenderMode, setBuilderRenderMode } = await import('@/lib/brain/builderRenderModeStore');

const show = () => act(async () => { render(<PubScreenPanel username="Bo" onClose={noop} />); });
const press = (name: string) => act(async () => { fireEvent.click(screen.getByRole('button', { name })); });
beforeEach(() => { m.me = { id: 'bo' }; m.holder = null; m.coming = []; vi.clearAllMocks(); });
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
  for (const name of ['Put it on', 'Turn off', 'Pause for everyone']) expect(screen.queryByRole('button', { name })).toBeNull();
  expect(screen.getByRole('button', { name: 'Mute for you' })).toBeTruthy();
});

it('sells the next spot while somebody else has the screen', async () => {
  m.holder = { ownerId: 'ann', name: 'Ann', from: 0, until: 1 };
  await show();
  expect(screen.getByText('Reserve the next spot')).toBeTruthy();
  expect(screen.getByText(/^Your time begins in 12 minutes/)).toBeTruthy();
  await press('5 SWARM');
  expect(m.reserve).toHaveBeenLastCalledWith(1, 'SWARM', { swarm: 5, credits: 1000 }, 'Bo');
});

it('says who is next, and tells whoever that is when their time begins', async () => {
  m.holder = { ownerId: 'ann', name: 'Ann', from: 0, until: 1 };
  m.coming = [{ ownerId: 'cy', name: 'Cy', from: 1, until: 2 }];
  await show();
  expect(screen.getByText('Next: Cy, in 12 minutes.')).toBeTruthy();
  cleanup();
  m.coming = [{ ownerId: 'bo', name: 'Bo', from: 1, until: 2 }];
  await show();
  expect(screen.getByText('You have the next spot. Your time begins in 12 minutes.')).toBeTruthy();
  expect(screen.getByText('Add more time to your spot')).toBeTruthy();
  expect(screen.queryByText(/^Next:/)).toBeNull();
  // Two are waiting: only the first has the next spot, and each sees who that is.
  cleanup();
  m.coming = [{ ownerId: 'bo', name: 'Bo', from: 1, until: 2 }, { ownerId: 'cy', name: 'Cy', from: 2, until: 3 }];
  await show();
  expect(screen.getByText('You have the next spot. Your time begins in 12 minutes.')).toBeTruthy();
  expect(screen.queryByText(/^Next:/)).toBeNull();
  cleanup();
  m.coming = [{ ownerId: 'cy', name: 'Cy', from: 1, until: 2 }, { ownerId: 'bo', name: 'Bo', from: 2, until: 3 }];
  await show();
  expect(screen.getByText('Next: Cy, in 12 minutes.')).toBeTruthy();
  expect(screen.getByText('You have a spot after that. Your time begins in 12 minutes.')).toBeTruthy();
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
  m.holder = { ownerId: 'ann', name: 'Ann', from: 0, until: 1 };
  cleanup();
  await show();
  expect(screen.getByText(/to reserve the next spot/)).toBeTruthy();
});

it('turns on Game mode from the remote, since films play in no other', async () => {
  setBuilderRenderMode('base');
  await show();
  await press('Turn on Game mode');
  expect(getBuilderRenderMode()).toBe('game');
  expect(screen.queryByRole('button', { name: 'Turn on Game mode' })).toBeNull();
});
