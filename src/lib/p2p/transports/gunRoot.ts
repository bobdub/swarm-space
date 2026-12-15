/**
 * Creating and fully disposing a Gun root (the object that owns the relay
 * WebSockets).
 *
 * The locked Gun browser build (0.2020.1241) has no `root.close()`, and
 * `root.off()` only detaches listeners: every relay socket stays open and a
 * closed one reconnects. Its reconnect loop (`websocket.js`) also checks
 * `opt.peers[peer.url]` only when it schedules a retry, and a retry that
 * fires while the document is hidden re-arms itself with an untracked timer
 * that later calls `open(peer)` without checking again.
 *
 * A socket that closes also takes its peer out of `opt.peers` (Gun's `bye`
 * handler) while that peer's retry timer is still pending, so the peer table
 * alone does not name every peer that may reconnect. `createGunRoot`
 * therefore remembers every peer object of the root: the configured ones and
 * any that later say `hi` (through this root's own event, not a global hook).
 *
 * `disposeGunRoot` is the one place that knows those internals. For each
 * relay peer this root ever had, it:
 *   1. removes the peer from `opt.peers` (so `reconnect()` bails),
 *   2. clears the saved retry timer (`peer.defer`),
 *   3. clears `peer.url`, so any untracked hidden-tab timer that still runs
 *      reaches `open(peer)` with no URL and opens nothing,
 *   4. detaches the socket's handlers (no reconnect, no `bye` bookkeeping)
 *      and closes it, whether it is open or still connecting.
 * It patches nothing global and never wraps or replaces the WebSocket
 * constructor; live roots keep Gun's native socket handling.
 */

// Gun ships no usable types.
export type GunRoot = any;
export type GunConstructor = (options: Record<string, unknown>) => any;

interface GunWire {
  readyState?: number;
  onopen: unknown;
  onclose: unknown;
  onerror: unknown;
  onmessage: unknown;
  close?: () => void;
}

interface GunPeer {
  id?: string;
  url?: string;
  wire?: GunWire | null;
  defer?: ReturnType<typeof setTimeout>;
  retry?: number;
}

/** Every peer object a root has had (closed peers leave `opt.peers` but may still have a retry pending). */
const knownPeers = new WeakMap<object, Set<GunPeer>>();

const importGun = () => import('gun');
let gunModuleLoader: () => Promise<unknown> = importGun;

/** Test hook: replace how the Gun module is loaded (null restores the real import). */
export function setGunModuleLoader(loader: (() => Promise<unknown>) | null): void {
  gunModuleLoader = loader ?? importGun;
}

/** Resolve the Gun constructor from the dynamic import (several export shapes exist). */
export async function loadGunConstructor(): Promise<GunConstructor | null> {
  const module = (await gunModuleLoader()) as any;
  if (module?.default && typeof module.default === 'function') return module.default;
  if (module?.default?.Gun && typeof module.default.Gun === 'function') return module.default.Gun;
  if (typeof module === 'function') return module;
  if (module?.Gun && typeof module.Gun === 'function') return module.Gun;
  return null;
}

/**
 * A Gun root for a relay list. Gun owns its native WebSocket: never pass a
 * wrapped or delayed socket here (see src/lib/p2p/AGENTS.md).
 */
export function createGunRoot(Gun: GunConstructor, peers: string[]): GunRoot {
  const root = Gun({
    peers: [...peers],
    radisk: false,
    localStorage: false,
  });
  const known = new Set<GunPeer>(Object.values(peerTable(root) ?? {}));
  knownPeers.set(root, known);
  try {
    root?._?.on?.('hi', function (this: { to?: { next?: (p: unknown) => void } }, peer: GunPeer) {
      if (peer && typeof peer === 'object') known.add(peer);
      this?.to?.next?.(peer);
    });
  } catch { /* the configured peers are still known */ }
  return root;
}


function peerTable(root: GunRoot): Record<string, GunPeer> | null {
  const peers = root?._?.opt?.peers;
  return peers && typeof peers === 'object' ? (peers as Record<string, GunPeer>) : null;
}

/** Close every relay socket of this root and stop it from reconnecting. Safe to call twice. */
export function disposeGunRoot(root: GunRoot): void {
  const table = peerTable(root);
  const all = new Set<GunPeer>(root && typeof root === 'object' ? knownPeers.get(root) ?? [] : []);
  if (table) {
    for (const key of Object.keys(table)) {
      const peer = table[key];
      delete table[key];
      if (peer && typeof peer === 'object') all.add(peer);
    }
  }
  for (const peer of all) {
    if (peer.defer !== undefined) {
      try { clearTimeout(peer.defer); } catch { /* ignore */ }
      peer.defer = undefined;
    }
    peer.retry = 0;
    peer.url = undefined;
    const wire = peer.wire;
    peer.wire = null;
    if (wire) {
      wire.onopen = null;
      wire.onclose = null;
      wire.onerror = null;
      wire.onmessage = null;
      try { wire.close?.(); } catch { /* ignore */ }
    }
  }
}

/** Relay sockets this root currently holds, by WebSocket readyState (diagnostics and tests). */
export function gunRootWireStates(root: GunRoot): number[] {
  const peers = peerTable(root);
  if (!peers) return [];
  const states: number[] = [];
  for (const peer of Object.values(peers)) {
    const state = peer?.wire?.readyState;
    if (typeof state === 'number') states.push(state);
  }
  return states;
}
