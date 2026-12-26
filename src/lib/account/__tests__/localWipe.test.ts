import { describe, it, expect, vi, afterEach } from 'vitest';
import { wipeLocalDatabases, wipeLocalSettings, describeLocalWipe } from '../localWipe';

type Behaviour = 'success' | 'error' | 'blocked' | 'blocked-then-success' | 'silent' | 'throw';

/** Minimal IDBFactory double: each database deletes (or not) per its behaviour. */
function fakeFactory(dbs: Record<string, Behaviour>, opts: { enumerable?: boolean } = {}) {
  const present = new Set(Object.keys(dbs));
  const factory: Record<string, unknown> = {
    deleteDatabase: (name: string) => {
      const behaviour = dbs[name];
      if (behaviour === 'throw') throw new Error('SecurityError');
      const req: Record<string, (() => void) | null> = { onsuccess: null, onerror: null, onblocked: null };
      setTimeout(() => {
        if (behaviour === 'success') { present.delete(name); req.onsuccess?.(); }
        else if (behaviour === 'error') req.onerror?.();
        else if (behaviour === 'blocked') req.onblocked?.();
        else if (behaviour === 'blocked-then-success') {
          req.onblocked?.();
          setTimeout(() => { present.delete(name); req.onsuccess?.(); }, 50);
        }
      }, 0);
      return req;
    },
  };
  if (opts.enumerable !== false) {
    factory.databases = async () => Array.from(present).map((name) => ({ name }));
  }
  return factory as unknown as IDBFactory;
}

const fast = { blockedGraceMs: 200, timeoutMs: 500 };

afterEach(() => { vi.useRealTimers(); });

describe('wipeLocalDatabases', () => {
  it('verifies when every database is deleted', async () => {
    const report = await wipeLocalDatabases(fakeFactory({ a: 'success', b: 'success' }), fast);
    expect(report.verified).toBe(true);
    expect(report.remaining).toEqual([]);
    expect(describeLocalWipe(report)).toMatchObject({ ok: true, canRetry: false });
  });

  it('does not claim success when a delete is blocked by another tab', async () => {
    const report = await wipeLocalDatabases(fakeFactory({ a: 'success', held: 'blocked' }), fast);
    expect(report.verified).toBe(false);
    expect(report.databases.find((d) => d.name === 'held')?.outcome).toBe('blocked');
    expect(report.remaining).toEqual(['held']);
    const summary = describeLocalWipe(report);
    expect(summary.ok).toBe(false);
    expect(summary.canRetry).toBe(true);
    expect(summary.message).toMatch(/1 local database was not removed/);
    expect(summary.message).toMatch(/other Swarm Space tabs/);
  });

  it('accepts a delete that completes after a brief block', async () => {
    const report = await wipeLocalDatabases(fakeFactory({ a: 'blocked-then-success' }), fast);
    expect(report.verified).toBe(true);
  });

  it('reports errors, throws and silent requests as not removed', async () => {
    const report = await wipeLocalDatabases(
      fakeFactory({ e: 'error', t: 'throw', s: 'silent', ok: 'success' }),
      fast,
    );
    const outcomes = Object.fromEntries(report.databases.map((d) => [d.name, d.outcome]));
    expect(outcomes).toEqual({ e: 'failed', t: 'failed', s: 'timed-out', ok: 'deleted' });
    expect(report.verified).toBe(false);
    expect(describeLocalWipe(report).message).toMatch(/^3 local databases were not removed/);
  });

  it('cannot verify when the browser cannot list databases', async () => {
    const report = await wipeLocalDatabases(fakeFactory({ a: 'success' }, { enumerable: false }), fast);
    expect(report).toMatchObject({ enumerated: false, verified: false });
    const summary = describeLocalWipe(report);
    expect(summary.ok).toBe(false);
    expect(summary.canRetry).toBe(false);
    expect(summary.message).toMatch(/couldn't confirm/);
  });

  it('cannot verify without IndexedDB at all', async () => {
    const report = await wipeLocalDatabases(undefined, fast);
    expect(report.verified).toBe(false);
  });

  it('a retry after the other tab closes succeeds', async () => {
    const dbs: Record<string, Behaviour> = { held: 'blocked' };
    const factory = fakeFactory(dbs);
    expect((await wipeLocalDatabases(factory, fast)).verified).toBe(false);
    dbs.held = 'success';
    expect((await wipeLocalDatabases(factory, fast)).verified).toBe(true);
  });

  it('never mentions peers or remote copies', async () => {
    for (const r of [
      await wipeLocalDatabases(fakeFactory({ a: 'success' }), fast),
      await wipeLocalDatabases(fakeFactory({ a: 'blocked' }), fast),
    ]) {
      expect(describeLocalWipe(r).message).not.toMatch(/peer|network|everywhere/i);
    }
  });
});

describe('wipeLocalSettings', () => {
  it('tells Swarm Browser to delete its other copy, also when it runs twice', () => {
    localStorage.setItem('me', 'alice');
    localStorage.setItem('swarm-browser:moved', 'then');
    wipeLocalSettings();
    wipeLocalSettings();
    expect({ ...localStorage }).toEqual({ 'swarm-browser:wiped': 'then' });
  });

  it('leaves nothing in an ordinary browser', () => {
    localStorage.clear();
    localStorage.setItem('me', 'alice');
    wipeLocalSettings();
    expect(localStorage.length).toBe(0);
  });
});
