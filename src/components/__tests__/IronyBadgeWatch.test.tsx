import 'fake-indexeddb/auto';
import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { IronyBadgeWatch } from '@/components/IronyBadgeWatch';
import { listAchievementDefinitions, listUserAchievementProgress } from '@/lib/achievementsStore';
import { settle } from '@/test/settle';

const auth = vi.hoisted(() => ({ user: null as { id: string; _guest?: boolean } | null, isLoading: false }));
const place = vi.hoisted(() => ({ app: true }));
const paid = vi.hoisted(() => vi.fn(async (_award: { userId: string; achievementSlug: string }) => {}));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => auth }));
vi.mock('@/lib/routing/appLink', () => ({ inSwarmBrowser: () => place.app }));
vi.mock('@/lib/credits', () => ({ awardAchievementCredits: paid }));
vi.mock('@/lib/notifications', () => ({ notifySystem: async () => {} }));
vi.mock('@/lib/blockchain/blockchainRecorder', () => ({ recordAchievementToBlockchain: async () => {} }));

/** Only a browser can make a trusted event, so the watcher's own listeners are handed one. */
const listeners = new Map<string, (event: Event) => void>();
const act = (name: string, isTrusted = true) => listeners.get(name)?.({ isTrusted } as Event);
const badges = async (userId: string) => (await listUserAchievementProgress(userId)).filter((row) => row.unlocked);

beforeEach(() => {
  listeners.clear();
  paid.mockClear();
  place.app = true;
  vi.spyOn(window, 'addEventListener').mockImplementation((name, on) => { listeners.set(name, on as (event: Event) => void); });
  vi.spyOn(window, 'removeEventListener').mockImplementation((name) => { listeners.delete(name); });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it.each(['pointerdown', 'keydown'])('gives a member the badge once, on a %s in the app', async (name) => {
  const id = `member-${name}`;
  auth.user = { id };
  const first = render(<IronyBadgeWatch />);
  act(name);
  await vi.waitFor(() => expect(paid).toHaveBeenCalledTimes(1));
  expect(paid.mock.calls[0][0]).toMatchObject({ userId: id, achievementSlug: 'irony' });
  expect((await badges(id)).map((row) => row.achievementId)).toEqual(['achv-irony']);
  expect((await listAchievementDefinitions()).find((row) => row.slug === 'irony')?.title).toBe('Irony');
  expect(listeners.size).toBe(0);

  first.unmount();
  render(<IronyBadgeWatch />);
  act(name);
  await settle();
  expect(paid).toHaveBeenCalledTimes(1);
});

it('gives nothing for opening the app, or for a press made by a script', async () => {
  auth.user = { id: 'idle' };
  render(<IronyBadgeWatch />);
  act('pointerdown', false);
  act('keydown', false);
  await settle();
  expect(await badges('idle')).toEqual([]);
  expect(listeners.size).toBe(2);
});

it('does not listen in an ordinary browser, or for a guest', () => {
  auth.user = { id: 'web' };
  place.app = false;
  render(<IronyBadgeWatch />);
  expect(listeners.size).toBe(0);
  cleanup();

  place.app = true;
  auth.user = { id: 'guest', _guest: true };
  render(<IronyBadgeWatch />);
  expect(listeners.size).toBe(0);
});
