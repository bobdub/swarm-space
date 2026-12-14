import { describe, it, expect, vi, beforeEach } from 'vitest';
import { finishPendingAccountWipe } from '../pendingWipe';
import { hasPendingAccountWipe, markPendingAccountWipe } from '../localWipe';

function factory(names: string[], blocked = new Set<string>()) {
  const present = new Set(names);
  return {
    databases: async () => [...present].map((name) => ({ name })),
    deleteDatabase: (name: string) => {
      const req: Record<string, (() => void) | null> = { onsuccess: null, onerror: null, onblocked: null };
      setTimeout(() => {
        if (blocked.has(name)) req.onblocked?.();
        else { present.delete(name); req.onsuccess?.(); }
      }, 0);
      return req;
    },
  } as unknown as IDBFactory;
}

const fast = { blockedGraceMs: 50, timeoutMs: 200 };

beforeEach(() => { localStorage.clear(); document.body.innerHTML = ''; });

describe('finishPendingAccountWipe (retry after reload)', () => {
  it('finishes the wipe, clears the marker and storage, and says so', async () => {
    markPendingAccountWipe();
    localStorage.setItem('leftover', 'x');
    const root = document.createElement('div');
    const reload = vi.fn();
    expect(await finishPendingAccountWipe(root, { factory: factory(['a', 'b']), options: fast, reload })).toBe(true);
    expect(hasPendingAccountWipe()).toBe(false);
    expect(localStorage.getItem('leftover')).toBeNull();
    expect(root.textContent).toMatch(/removed from this device/);
    (root.querySelector('button') as HTMLButtonElement).click();
    expect(reload).toHaveBeenCalled();
  });

  it('keeps the marker and offers Retry while a database is still blocked', async () => {
    markPendingAccountWipe();
    const root = document.createElement('div');
    const reload = vi.fn();
    expect(await finishPendingAccountWipe(root, { factory: factory(['a', 'held'], new Set(['held'])), options: fast, reload })).toBe(false);
    expect(hasPendingAccountWipe()).toBe(true);
    expect(root.textContent).toMatch(/1 local database was not removed/);
    const labels = [...root.querySelectorAll('button')].map((b) => b.textContent);
    expect(labels).toEqual(['Retry', 'Leave anyway']);
    // Leave anyway drops the marker so the app starts normally.
    (root.querySelectorAll('button')[1] as HTMLButtonElement).click();
    expect(hasPendingAccountWipe()).toBe(false);
    expect(reload).toHaveBeenCalled();
  });
});
