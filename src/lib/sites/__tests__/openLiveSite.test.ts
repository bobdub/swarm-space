import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { openLiveSite } from '../openLiveSite';
import type { SwarmSite } from '../siteStore';

const site = { address: 'cats~abc', content: { title: 'Cats', html: '<p>Meow</p>', css: '', js: '' } } as SwarmSite;
const page = window as { Capacitor?: unknown };
let open: ReturnType<typeof vi.fn>;

beforeEach(() => {
  open = vi.fn(() => null);
  vi.stubGlobal('open', open);
});
afterEach(() => { delete page.Capacitor; vi.unstubAllGlobals(); });

it('opens no tab or window on the web and in Swarm Browser', async () => {
  expect(await openLiveSite(site)).toBe(false);
  expect(open).not.toHaveBeenCalled();
});

it('uses the sandboxed screen on Android, and says when that fails', async () => {
  const show = vi.fn(async () => ({}));
  page.Capacitor = { Plugins: { SwarmSites: { open: show } } };
  expect(await openLiveSite(site)).toBe(true);
  expect(show).toHaveBeenCalledWith({ title: 'Cats', html: expect.stringContaining('<p>Meow</p>') });
  expect(open).not.toHaveBeenCalled();
  show.mockRejectedValue(new Error('too old'));
  await expect(openLiveSite(site)).rejects.toThrow('too old');
});
