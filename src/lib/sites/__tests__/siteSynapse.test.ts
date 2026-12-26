import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mesh = vi.hoisted(() => ({ missing: [] as { address: string; size: number }[], asked: [] as string[], has: true }));
vi.mock('../siteStore', () => ({ missingPages: async () => mesh.missing.filter(({ address }) => !mesh.asked.includes(address)) }));
vi.mock('../siteSync', () => ({ fetchAhead: async (address: string) => { mesh.asked.push(address); return mesh.has; } }));

const KB = 1024;
const pages = (prefix: string, count: number, size = KB) => Array.from({ length: count }, (_, i) => ({ address: `${prefix}${i}`, size }));
const related = (list: string[]) => list.filter((a) => a.startsWith('near'));
const near = (count: number) => pages('near', count).map((p) => p.address);
let synapse: typeof import('../siteSynapse');
let registerCallActivityProbe: typeof import('@/lib/p2p/callActivity').registerCallActivityProbe;

beforeEach(async () => {
  vi.useFakeTimers();
  vi.resetModules();
  Object.assign(mesh, { missing: [], asked: [], has: true });
  ({ registerCallActivityProbe } = await import('@/lib/p2p/callActivity'));
  synapse = await import('../siteSynapse');
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });
const wait = (ms = 13_000) => vi.advanceTimersByTimeAsync(ms);

describe('preloading related pages', () => {
  it('asks for four at most, each behind an unrelated one, after a wait', async () => {
    mesh.missing = [...pages('near', 9), ...pages('far', 30)];
    synapse.preloadSites(near(9));
    await wait(3_900);
    expect(mesh.asked).toEqual([]);
    await wait();
    expect(related(mesh.asked).sort()).toEqual(near(4));
    expect(mesh.asked).toHaveLength(8);
  });

  it('asks for nothing it could not hide, and nothing already here', async () => {
    mesh.missing = [...pages('near', 3), ...pages('far', 1)];
    synapse.preloadSites(near(3));
    await wait();
    expect(related(mesh.asked)).toEqual(['near0']);
    mesh.asked = [];
    mesh.missing = pages('far', 5);
    synapse.preloadSites(near(3));
    await wait();
    expect(mesh.asked).toEqual([]);
  });

  it('keeps to its size limits, counting only what arrived', async () => {
    const size = 500 * KB;
    const round = async (n: number) => {
      mesh.asked = [];
      mesh.missing = [...pages('near', 4, size), ...pages(`far${n}-`, 9, size)];
      synapse.preloadSites(near(4));
      await wait();
      return mesh.asked.length;
    };
    mesh.has = false;
    for (let i = 0; i < 12; i++) expect(await round(i)).toBe(4);
    mesh.has = true;
    let total = 0;
    for (let i = 0; i < 12; i++) total += await round(i);
    expect(total * size).toBeLessThanOrEqual(synapse.synapseLimits.sessionBytes);
    expect(total).toBe(32);
  });

  it('waits for a call to end, and stops between pages when one begins', async () => {
    let call = true;
    registerCallActivityProbe(() => call);
    mesh.missing = [...pages('near', 4), ...pages('far', 9)];
    synapse.preloadSites(near(4));
    await wait(120_000);
    expect(mesh.asked).toEqual([]);
    // It ends, and the next one starts after a page.
    registerCallActivityProbe(() => call || mesh.asked.length >= 1);
    call = false;
    await wait(60_000);
    expect(mesh.asked).toHaveLength(1);
    // Whatever hides that page is still asked for afterwards, wherever the member has gone meanwhile.
    synapse.preloadSites([]);
    registerCallActivityProbe(null);
    await wait(60_000);
    expect(related(mesh.asked)).toHaveLength(4);
    expect(mesh.asked).toHaveLength(8);
  });

  it('respects data saving, and drops the last list for a new one', async () => {
    mesh.missing = [...pages('near', 2), ...pages('far', 9)];
    Object.defineProperty(navigator, 'connection', { configurable: true, value: { saveData: true } });
    synapse.preloadSites(near(2));
    await wait(60_000);
    expect(mesh.asked).toEqual([]);
    Reflect.deleteProperty(navigator, 'connection');
    synapse.preloadSites([]);
    await wait(60_000);
    expect(mesh.asked).toEqual([]);
  });
});
