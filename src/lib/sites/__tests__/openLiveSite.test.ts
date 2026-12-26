import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { markSiteView, openLiveSite } from '../openLiveSite';
import type { SwarmSite } from '../siteStore';

const site = { address: 'cats~abc', content: { title: 'Cats', html: '<p>Meow</p>', css: '', js: '' } } as SwarmSite;
const page = window as { Capacitor?: unknown };
let held: string[];
let open: ReturnType<typeof vi.fn>;

beforeEach(() => {
  held = [];
  open = vi.fn(() => null);
  vi.stubGlobal('open', open);
  vi.stubGlobal('navigator', {
    locks: {
      query: async () => ({ held: held.map((name) => ({ name })) }),
      request: async (name: string, _options: unknown, hold: () => Promise<void>) => {
        held.push(name);
        await hold();
        held.splice(held.indexOf(name), 1);
      },
    },
  });
});
afterEach(() => { delete page.Capacitor; vi.unstubAllGlobals(); });

it('opens the page in a tab with no line back to the editor', async () => {
  await openLiveSite(site);
  expect(open).toHaveBeenCalledWith('/sites/cats~abc', '_blank', 'noopener');
});

it('opens no second tab while one shows the site, unless asked', async () => {
  const leave = markSiteView(site.address);
  await openLiveSite(site);
  expect(open).not.toHaveBeenCalled();
  await openLiveSite(site, true);
  expect(open).toHaveBeenCalledTimes(1);
  leave();
  await vi.waitFor(() => expect(held).toEqual([]));
  await openLiveSite(site);
  expect(open).toHaveBeenCalledTimes(2);
});

it('opens where the browser has no locks', async () => {
  vi.stubGlobal('navigator', {});
  markSiteView(site.address)();
  await openLiveSite(site);
  expect(open).toHaveBeenCalledTimes(1);
});

it('uses the sandboxed screen on Android, and says when that fails', async () => {
  const show = vi.fn(async () => ({}));
  page.Capacitor = { Plugins: { SwarmSites: { open: show } } };
  await openLiveSite(site);
  expect(show).toHaveBeenCalledWith({ title: 'Cats', html: expect.stringContaining('<p>Meow</p>') });
  expect(open).not.toHaveBeenCalled();
  show.mockRejectedValue(new Error('too old'));
  await expect(openLiveSite(site)).rejects.toThrow('too old');
});
