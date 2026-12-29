import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MESH_TAB_WAIT_MS, MeshTab } from '../meshTab';

type Ask = { run: () => Promise<unknown> | undefined; fail: (error: Error) => void };

/** One origin's Web Locks, as a browser keeps them: each name its own. */
function browserLocks() {
  const named = new Map<string, LockManager>();
  return {
    request: (name: string, options: LockOptions, run: () => Promise<unknown>) => {
      if (!named.has(name)) named.set(name, oneLock());
      return named.get(name)!.request(name, options, run);
    },
  } as unknown as LockManager;
}

/** One lock: one holder, a line, and `steal`. */
function oneLock() {
  let holder: Ask | null = null;
  const line: Ask[] = [];
  const next = () => {
    const ask = line.shift();
    if (ask) hold(ask);
  };
  const hold = (ask: Ask) => {
    holder = ask;
    void Promise.resolve(ask.run()).then(() => { if (holder === ask) { holder = null; next(); } });
  };
  return {
    request: (_name: string, options: LockOptions, run: () => Promise<unknown> | undefined) => new Promise((_done, fail) => {
      const ask = { run, fail };
      if (options.steal) {
        holder?.fail(new DOMException('stolen', 'AbortError'));
        hold(ask);
        return;
      }
      options.signal?.addEventListener('abort', () => {
        const at = line.indexOf(ask);
        if (at >= 0) line.splice(at, 1);
        fail(new DOMException('aborted', 'AbortError'));
      });
      if (holder) line.push(ask); else hold(ask);
    }),
  } as unknown as LockManager;
}

const settle = () => vi.advanceTimersByTimeAsync(0);

describe('the one tab of a browser that is on the mesh', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  const tab = (locks: LockManager | undefined, nodeId = 'mine') => {
    const events = { onLost: vi.fn(), onFree: vi.fn() };
    return { ...events, it: new MeshTab(events, () => nodeId, locks) };
  };

  it('is the first one; the second learns it is not, and gets its turn when the first leaves', async () => {
    const locks = browserLocks();
    const [first, second] = [tab(locks), tab(locks)];
    expect(await first.it.claim()).toBe(true);
    const asked = second.it.claim();
    await vi.advanceTimersByTimeAsync(MESH_TAB_WAIT_MS);
    expect(await asked).toBe(false);
    expect(second.it.isElsewhere()).toBe(true);
    first.it.release();
    await settle();
    expect(second.onFree).toHaveBeenCalledTimes(1);
    expect(second.it.isElsewhere()).toBe(false);
    expect(await second.it.claim()).toBe(true);
  });

  it("leaves a bot's tab alone, which has an id of its own", async () => {
    const locks = browserLocks();
    const [mine, bot, otherBot] = [tab(locks), tab(locks, 'bot-1'), tab(locks, 'bot-2')];
    expect(await Promise.all([mine, bot, otherBot].map((t) => t.it.claim()))).toEqual([true, true, true]);
    expect(mine.onLost).not.toHaveBeenCalled();
  });

  it('says nothing about a page that is only being reloaded', async () => {
    const locks = browserLocks();
    const [old, reloaded] = [tab(locks), tab(locks)];
    await old.it.claim();
    const asked = reloaded.it.claim();
    const changed = vi.fn();
    reloaded.it.subscribe(changed);
    old.it.release();
    expect(await asked).toBe(true);
    expect(changed).toHaveBeenCalledTimes(1);
    expect(reloaded.onFree).not.toHaveBeenCalled();
  });

  it('is the one the person picks; the other leaves and may be picked again', async () => {
    const locks = browserLocks();
    const [first, second] = [tab(locks), tab(locks)];
    await first.it.claim();
    const asked = second.it.claim();
    await vi.advanceTimersByTimeAsync(MESH_TAB_WAIT_MS);
    await asked;
    expect(await second.it.take()).toBe(true);
    await settle();
    expect(first.onLost).toHaveBeenCalledTimes(1);
    expect(first.it.isElsewhere()).toBe(true);
    expect(await first.it.take()).toBe(true);
    await settle();
    expect(second.onLost).toHaveBeenCalledTimes(1);
    expect(first.it.isElsewhere()).toBe(false);
  });

  it('can start again right after it was stopped', async () => {
    const one = tab(browserLocks());
    const before = one.it.claim();
    one.it.release();
    expect(await one.it.claim()).toBe(true);
    await before;
  });

  it('is any tab where the browser has no Web Locks, or refuses them', async () => {
    expect(await tab(undefined).it.claim()).toBe(true);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const refused = { request: async () => { throw new DOMException('no', 'SecurityError'); } } as unknown as LockManager;
    expect(await tab(refused).it.claim()).toBe(true);
  });
});
