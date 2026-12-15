/**
 * One Gun root per tab for each relay configuration and traffic class.
 *
 * A Gun root owns the relay WebSockets; a graph subscription only selects
 * messages. Consumers that talk to the same relays with the same options
 * (and the same traffic class) lease one root instead of each opening its
 * own sockets. Everything else stays per consumer: graph keys, inbox
 * targeting, TTLs, filters, deduplication, BroadcastChannel and status live
 * in each GunAdapter.
 *
 * - Pooled by: traffic class + relay list in priority order + root options
 *   (radisk:false, localStorage:false, native WebSocket).
 * - Concurrent acquisitions share one initialization; a failed one is
 *   dropped from the pool, so the next acquisition starts fresh.
 * - Subscriptions are reference counted per graph key. A graph key is
 *   detached (`get(key).off()`) only when its last subscriber leaves, so a
 *   consumer leaving never silences another one on the same key. There is
 *   never a root-wide `off()`.
 * - When the last lease is released the root is disposed (sockets closed,
 *   retries cancelled; see gunRoot.ts), after an optional short flush delay.
 *   A new acquisition during that delay keeps the root.
 */
import { createGunRoot, disposeGunRoot, loadGunConstructor, type GunRoot } from './gunRoot';

/**
 * Traffic classes that may share sockets. 'coordination' carries discovery,
 * presence, knocks, registry listings, stalled-dial relay and room setup;
 * 'torrent' stays separate because a failed mesh send can put piece bytes on
 * Gun. Anything else gets a private root.
 */
export type GunTrafficClass = 'coordination' | 'torrent';

export type GunGraphHandler = (data: unknown, key: string) => void;

export interface GunLease {
  readonly root: GunRoot;
  /** Listen to `map()` entries of `graphKey`. Returns an idempotent unsubscribe. */
  subscribe(graphKey: string, handler: GunGraphHandler): () => void;
  /** Release this lease (idempotent). Its subscriptions end at once; the root closes when no lease is left. */
  release(flushMs?: number): void;
}

interface KeySubscription {
  handlers: Set<GunGraphHandler>;
  chain: { off(): void };
}

interface PoolEntry {
  key: string;
  peers: string[];
  leases: number;
  root: GunRoot | null;
  ready: Promise<GunRoot>;
  failed: boolean;
  disposed: boolean;
  subs: Map<string, KeySubscription>;
  disposeTimer: ReturnType<typeof setTimeout> | null;
}

const pool = new Map<string, PoolEntry>();
let privateCounter = 0;

/** Pool key for one relay configuration and traffic class. */
export function gunPoolKey(peers: string[], trafficClass: GunTrafficClass | null): string {
  const cls = trafficClass ?? `private-${++privateCounter}`;
  return JSON.stringify({ cls, peers, radisk: false, localStorage: false });
}

function createEntry(key: string, peers: string[]): PoolEntry {
  const entry: PoolEntry = {
    key,
    peers: [...peers],
    leases: 0,
    root: null,
    ready: Promise.resolve(null),
    failed: false,
    disposed: false,
    subs: new Map(),
    disposeTimer: null,
  };
  entry.ready = (async () => {
    const Gun = await loadGunConstructor();
    if (!Gun) throw new Error('GUN constructor not found in module');
    if (entry.disposed) throw new Error('Gun pool entry released before it started');
    const root = createGunRoot(Gun, entry.peers);
    entry.root = root;
    return root;
  })();
  entry.ready.catch(() => {
    entry.failed = true;
    if (pool.get(key) === entry) pool.delete(key);
  });
  return entry;
}

function disposeEntry(entry: PoolEntry): void {
  if (entry.disposed) return;
  entry.disposed = true;
  if (entry.disposeTimer) { clearTimeout(entry.disposeTimer); entry.disposeTimer = null; }
  if (pool.get(entry.key) === entry) pool.delete(entry.key);
  for (const sub of entry.subs.values()) {
    try { sub.chain.off(); } catch { /* ignore */ }
  }
  entry.subs.clear();
  const root = entry.root;
  entry.root = null;
  if (root) disposeGunRoot(root);
}

function subscribeEntry(entry: PoolEntry, graphKey: string, handler: GunGraphHandler): () => void {
  let sub = entry.subs.get(graphKey);
  if (!sub) {
    const root = entry.root;
    const chain = root.get(graphKey);
    const handlers = new Set<GunGraphHandler>();
    chain.map().on((data: unknown, key: string) => {
      for (const h of [...handlers]) {
        try { h(data, key); } catch (error) { console.warn('[GunPool] Subscriber failed', error); }
      }
    });
    sub = { handlers, chain };
    entry.subs.set(graphKey, sub);
  }
  const current = sub;
  current.handlers.add(handler);
  let active = true;
  return () => {
    if (!active) return;
    active = false;
    current.handlers.delete(handler);
    if (current.handlers.size > 0 || entry.subs.get(graphKey) !== current) return;
    entry.subs.delete(graphKey);
    try { current.chain.off(); } catch { /* ignore */ }
  };
}

/**
 * Lease the shared root for `peers` and `trafficClass` (null: a private root).
 * Rejects when Gun cannot be loaded or built; the failed entry is not reused.
 */
export async function acquireGunRoot(peers: string[], trafficClass: GunTrafficClass | null): Promise<GunLease> {
  const key = gunPoolKey(peers, trafficClass);
  let entry = pool.get(key);
  if (!entry || entry.failed || entry.disposed) {
    entry = createEntry(key, peers);
    pool.set(key, entry);
  }
  const held = entry;
  held.leases++;
  if (held.disposeTimer) { clearTimeout(held.disposeTimer); held.disposeTimer = null; }

  let root: GunRoot;
  try {
    root = await held.ready;
  } catch (error) {
    held.leases--;
    throw error;
  }

  const unsubs = new Set<() => void>();
  let released = false;
  return {
    root,
    subscribe(graphKey, handler) {
      if (released || held.disposed) return () => {};
      const off = subscribeEntry(held, graphKey, handler);
      const unsubscribe = () => { unsubs.delete(unsubscribe); off(); };
      unsubs.add(unsubscribe);
      return unsubscribe;
    },
    release(flushMs = 0) {
      if (released) return;
      released = true;
      for (const off of [...unsubs]) off();
      held.leases--;
      if (held.leases > 0 || held.disposed) return;
      if (flushMs > 0) {
        if (held.disposeTimer) clearTimeout(held.disposeTimer);
        held.disposeTimer = setTimeout(() => {
          held.disposeTimer = null;
          if (held.leases === 0) disposeEntry(held);
        }, flushMs);
      } else {
        disposeEntry(held);
      }
    },
  };
}

/** Live pool entries (diagnostics and tests): leases and subscribed graph keys per root. */
export function getGunPoolStats(): Array<{ key: string; leases: number; graphKeys: Record<string, number> }> {
  return [...pool.values()].map((e) => ({
    key: e.key,
    leases: e.leases,
    graphKeys: Object.fromEntries([...e.subs].map(([k, s]) => [k, s.handlers.size])),
  }));
}
