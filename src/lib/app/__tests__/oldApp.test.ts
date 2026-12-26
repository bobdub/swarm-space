import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { isOldApp, tellOfOldApp } from '../oldApp';

const stored = vi.hoisted(() => new Map<string, { link?: string }>());
vi.mock('@/lib/store', () => ({
  get: async (_store: string, id: string) => stored.get(id),
  put: async (_store: string, value: { id: string }) => { stored.set(value.id, value); },
}));

const answers = (body: unknown) => vi.stubGlobal('fetch', vi.fn(async () => Response.json(body)));

beforeEach(() => stored.clear());
afterEach(() => vi.unstubAllGlobals());

it('knows an app that cannot update itself, and only an app', async () => {
  answers({ release: 384, id: 'a' });
  expect(await isOldApp('swarm.localhost')).toBe(true);
  expect(await isOldApp('swarm-space.lovable.app')).toBe(false);
  answers({ release: 384, id: 'a', app: '1.12.98' });
  expect(await isOldApp('swarm.localhost')).toBe(false);
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
  expect(await isOldApp('swarm.localhost')).toBe(false);
});

it('tells each member once, with the way to the downloads', async () => {
  answers({ release: 384, id: 'a' });
  await tellOfOldApp('bob');
  expect(stored.size).toBe(0);

  vi.stubGlobal('location', { hostname: 'swarm.localhost' });
  await tellOfOldApp('bob');
  const [notice] = stored.values();
  expect(notice?.link).toBe('/download');
  await tellOfOldApp('bob');
  expect([...stored.values()]).toEqual([notice]);
});
