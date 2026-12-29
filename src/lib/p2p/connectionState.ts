/**
 * Unified Connection State Store
 *
 * Single source of truth for P2P network preferences.
 * Replaces fragmented localStorage keys: p2p-enabled, p2p-swarm-mesh-enabled,
 * p2p-swarm-mesh-mode, flux_network_mode.
 */

import { linkOpenedAfter } from './linkVisit';

export type NetworkMode = 'swarm' | 'builder';

export interface ConnectionState {
  enabled: boolean;
  mode: NetworkMode;
  lastConnectedAt: number | null;
  /**
   * When the person turned the network off or paused it, until it is turned
   * on again. Nothing the app does by itself may start the network meanwhile.
   */
  turnedOffAt?: number | null;
  /** A pause that ends by itself ends then. */
  resumeAt?: number | null;
}

const STORAGE_KEY = 'p2p-connection-state';

const DEFAULT_STATE: ConnectionState = {
  enabled: false,
  mode: 'swarm',
  lastConnectedAt: null,
};

// Legacy keys to migrate from
const LEGACY_KEYS = [
  'p2p-enabled',
  'p2p-swarm-mesh-enabled',
  'p2p-swarm-mesh-mode',
  'flux_network_mode',
] as const;

type Listener = (state: ConnectionState) => void;
const listeners = new Set<Listener>();
let cached: ConnectionState | null = null;

function notify(state: ConnectionState): void {
  for (const listener of listeners) {
    try {
      listener(state);
    } catch (err) {
      console.warn('[connectionState] listener error', err);
    }
  }
}

/**
 * Migrate from legacy scattered localStorage keys into the unified store.
 * Runs once on first load if the unified key doesn't exist yet.
 */
function migrateLegacyKeys(): ConnectionState {
  const state = { ...DEFAULT_STATE };

  try {
    const legacyEnabled = localStorage.getItem('p2p-enabled');
    if (legacyEnabled === 'true') {
      state.enabled = true;
    }

    const legacyMode = localStorage.getItem('flux_network_mode');
    const legacySwarmMode = localStorage.getItem('p2p-swarm-mesh-mode');

    if (legacyMode === 'builder') {
      state.mode = 'builder';
    } else if (legacyMode === 'swarm') {
      state.mode = 'swarm';
    } else if (legacySwarmMode === 'false') {
      state.mode = 'builder';
    } else if (legacySwarmMode === 'true') {
      state.mode = 'swarm';
    }

    // ── Also check the standalone swarm-mesh-flags key ──
    // Older accounts may have this set to enabled without the unified key
    try {
      const swarmFlags = localStorage.getItem('swarm-mesh-flags');
      if (swarmFlags) {
        const parsed = JSON.parse(swarmFlags);
        if (parsed?.enabled === true) {
          state.enabled = true;
          console.log('[connectionState] Adopted enabled=true from swarm-mesh-flags');
        }
      }
    } catch { /* ignore */ }

    // Persist unified state
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));

    // Clean up legacy keys
    for (const key of LEGACY_KEYS) {
      localStorage.removeItem(key);
    }

    console.log('[connectionState] Migrated legacy keys →', state);
  } catch (err) {
    console.warn('[connectionState] Migration failed', err);
  }

  return state;
}

/**
 * Load the connection state from localStorage.
 * On first load, migrates from legacy keys if needed.
 */
export function loadConnectionState(): ConnectionState {
  if (cached) return cached;

  if (typeof window === 'undefined') {
    cached = { ...DEFAULT_STATE };
    return cached;
  }

  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<ConnectionState>;
      cached = {
        enabled: typeof parsed.enabled === 'boolean' ? parsed.enabled : DEFAULT_STATE.enabled,
        mode: parsed.mode === 'builder' ? 'builder' : 'swarm',
        lastConnectedAt: typeof parsed.lastConnectedAt === 'number' ? parsed.lastConnectedAt : null,
        ...(typeof parsed.turnedOffAt === 'number' ? { turnedOffAt: parsed.turnedOffAt } : {}),
        ...(typeof parsed.resumeAt === 'number' ? { resumeAt: parsed.resumeAt } : {}),
      };
      return cached;
    }
  } catch (err) {
    console.warn('[connectionState] Failed to parse stored state', err);
  }

  // No unified key found — migrate
  cached = migrateLegacyKeys();
  return cached;
}

/**
 * Save and broadcast a new connection state.
 */
export function saveConnectionState(state: ConnectionState): void {
  cached = state;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch (err) {
    console.warn('[connectionState] Failed to save', err);
  }
  notify(state);
}

// The choice belongs to the browser: one made in another tab counts here too.
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key !== STORAGE_KEY || event.newValue === null) return;
    cached = null;
    notify(loadConnectionState());
  });
}

/**
 * Update partial fields and broadcast. Enabling the network ends a pause or Disconnect.
 */
export function updateConnectionState(partial: Partial<ConnectionState>): void {
  const current = loadConnectionState();
  const next: ConnectionState = {
    ...current,
    ...(partial.enabled && current.turnedOffAt ? { turnedOffAt: null, resumeAt: null } : {}),
    ...partial,
  };
  saveConnectionState(next);
}

/**
 * Subscribe to connection state changes.
 * Fires immediately with the current value.
 */
export function subscribeToConnectionState(listener: Listener): () => void {
  listeners.add(listener);
  try {
    listener(loadConnectionState());
  } catch (err) {
    console.warn('[connectionState] listener error during subscription', err);
  }
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Read the current mode without loading full state.
 */
export function getConnectionMode(): NetworkMode {
  return loadConnectionState().mode;
}

/**
 * May the app start the network without the person asking for it here and now?
 * Not after they turned it off, unless they opened a link (an invite, a shared
 * post) since then, or whoever is here now came after it: `arrivedAt` is when a
 * guest did. Signing in clears the choice for a member; a guest never signs in.
 */
export function mayStartNetwork(arrivedAt = 0): boolean {
  const { turnedOffAt } = loadConnectionState();
  return !turnedOffAt || arrivedAt > turnedOffAt || linkOpenedAfter(turnedOffAt);
}

/**
 * Read whether network is flagged enabled.
 */
export function isConnectionEnabled(): boolean {
  return loadConnectionState().enabled;
}
