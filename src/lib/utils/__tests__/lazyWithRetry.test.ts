/**
 * A route chunk whose download hangs (a connection that died during a long
 * Brain session) must not leave the page on the spinner forever: after
 * CHUNK_IMPORT_TIMEOUT_MS the page reloads itself.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CHUNK_IMPORT_TIMEOUT_MS, importWithRetry } from '@/lib/utils/lazyWithRetry';

describe('importWithRetry', () => {
  const replace = vi.fn();
  beforeEach(() => {
    vi.useFakeTimers();
    sessionStorage.clear();
    replace.mockReset();
    vi.stubGlobal('location', { href: 'https://example.test/projects/p1', replace, reload: vi.fn() });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('resolves a chunk that loads', async () => {
    await expect(importWithRetry(() => Promise.resolve({ default: 1 }))).resolves.toEqual({ default: 1 });
    expect(replace).not.toHaveBeenCalled();
  });

  it('reloads the page when the import never settles', async () => {
    const factory = vi.fn(() => new Promise<never>(() => {}));
    void importWithRetry(factory);
    await vi.advanceTimersByTimeAsync(CHUNK_IMPORT_TIMEOUT_MS - 1);
    expect(replace).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2);
    expect(replace).toHaveBeenCalledTimes(1);
    expect(String(replace.mock.calls[0][0])).toContain('/projects/p1?_r=');
    // A hung import is not retried in place.
    expect(factory).toHaveBeenCalledTimes(1);
  });

  it('after one timeout reload, a slow chunk is waited for instead of reloading again', async () => {
    void importWithRetry(() => new Promise<never>(() => {}));
    await vi.advanceTimersByTimeAsync(CHUNK_IMPORT_TIMEOUT_MS + 1);
    expect(replace).toHaveBeenCalledTimes(1);
    // The page came back (boot clears the ordinary reload flag) and the chunk is slow again.
    sessionStorage.removeItem('lovable:chunk-reload');
    let resolveSlow: (v: { default: number }) => void = () => {};
    const slow = importWithRetry(() => new Promise<{ default: number }>((r) => { resolveSlow = r; }));
    await vi.advanceTimersByTimeAsync(CHUNK_IMPORT_TIMEOUT_MS * 3);
    expect(replace).toHaveBeenCalledTimes(1);
    resolveSlow({ default: 2 });
    await expect(slow).resolves.toEqual({ default: 2 });
  });

  it('passes through errors that are not chunk failures', async () => {
    await expect(importWithRetry(() => Promise.reject(new Error('boom')))).rejects.toThrow('boom');
  });
});
