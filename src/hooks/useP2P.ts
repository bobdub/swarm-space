/**
 * React hook for P2P networking
 */

import { APP_DB_NAME } from "@/lib/blockchain/network";
import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  P2PManager,
  P2PStats,
  P2PStatus,
  type EnsureManifestOptions,
  type ConnectOptions,
  type P2PControlState,
  type ControlResumeTargets,
  type P2PControlFlag,
  type PendingPeer,
  type PeerConnectionDetail,
  type PeerJSEndpoint,
  type PeerJSSignalingConfiguration,
  type P2PTransportKey,
  type P2PTransportStatus,
  setActiveP2PManager,
} from '@/lib/p2p/manager';
import type { Post } from '@/types';
import type { Comment } from '@/types';
import { getCurrentUser } from '@/lib/auth';
import { loadRendezvousConfig } from '@/lib/p2p/rendezvousConfig';
import type { AchievementEvent } from '@/lib/achievements';
import type { Manifest } from '@/lib/store';
import type { DiscoveredPeer } from '@/lib/p2p/discovery';
import {
  getP2PDiagnostics,
  recordP2PDiagnostic,
  type P2PDiagnosticEvent
} from '@/lib/p2p/diagnostics';
import { NODE_DASHBOARD_OPEN_EVENT } from '@/lib/p2p/nodeDashboardEvents';
import { createDefaultPeerJSSignalingConfig } from '@/lib/p2p/peerjs-adapter';
import { verifyManifestSignature, verifyPostSignature } from '@/lib/p2p/replication';
import {
  deriveBlockedPeerIds,
  deriveOutboundBlockedPeerIds,
  upsertBlocklistEntry,
  removeBlocklistEntry,
  type BlocklistEntry,
  type BlocklistDirection,
  diffNodeBlocks,
} from '@/lib/p2p/blocklistStore';
import { isGuestUser } from '@/lib/preview/guestAccess';
import { applyNodeBlocks, NODE_BLOCKS_EVENT } from '@/lib/p2p/accountNodeBlocks';
import {
  getBlockPersistenceSnapshot,
  loadPersistentBlocklist,
  persistBlocklistEntries,
} from '@/lib/p2p/blockPersistence';
import {
  getFeatureFlags,
  setFeatureFlag,
  subscribeToFeatureFlags,
  type FeatureFlags,
} from '@/config/featureFlags';
import type { TransportStateValue } from '@/lib/p2p/transports/types';
import { getKnownNodeIds, isAutoConnectEnabled, getLocalNodeId } from '@/lib/p2p/knownPeers';
import {
  loadConnectionState,
  subscribeToConnectionState,
  updateConnectionState,
} from '@/lib/p2p/connectionState';
import { cancelManualConnect, getManualConnects, matchesManualTarget } from '@/lib/p2p/manualConnect';
import { getStandaloneBuilderMode } from '@/lib/p2p/builderMode.standalone-archived';
import { getSwarmMeshStandalone } from '@/lib/p2p/swarmMesh.standalone';
import { cellAllowsMeshBroadcast } from '@/lib/p2p/userCell';
import { peerWalletConnections } from '@/lib/p2p/peerWalletConnections';
import { useAuthReady } from '@/hooks/useAuthReady';
import { getLoadingPriority } from '@/lib/settings/loadingPriority';

async function notifyAchievements(event: AchievementEvent): Promise<void> {
  try {
    const module = await import('@/lib/achievements');
    await module.evaluateAchievementEvent(event);
  } catch (error) {
    console.warn('[useP2P] Failed to notify achievements', error);
  }
}

/** Dials for a link in the address bar, which a reload repeats. */
const LINK_DIALS = new Set(['brain-invite', 'preview-mode-dial']);

let p2pManager: P2PManager | null = null;
// Module-level guard: once P2P has been enabled in this session, block
// duplicate enablement from effects that re-fire on navigation.
let sessionEnabled = false;
// Module-level in-flight lock: concurrent callers (auth-ready effect,
// `user-login` listener, manual toggle) await the same enable promise instead
// of racing the `p2pManager` reassignment block.
let inflightEnable: Promise<void> | null = null;

const createOfflineStats = (): P2PStats => ({
  status: 'offline' as P2PStatus,
  connectedPeers: 0,
  discoveredPeers: 0,
  localContent: 0,
  networkContent: 0,
  activeRequests: 0,
  rendezvousPeers: 0,
  lastRendezvousSync: null,
  uptimeMs: 0,
  bytesUploaded: 0,
  bytesDownloaded: 0,
  relayCount: 0,
  pingCount: 0,
  connectionAttempts: 0,
  successfulConnections: 0,
  failedConnectionAttempts: 0,
  rendezvousAttempts: 0,
  rendezvousSuccesses: 0,
  rendezvousFailures: 0,
  rendezvousFailureStreak: 0,
  timeToFirstPeerMs: null,
  lastBeaconLatencyMs: null,
  metrics: {
    uptimeMs: 0,
    bytesUploaded: 0,
    bytesDownloaded: 0,
    relayCount: 0,
    pingCount: 0,
    connectionAttempts: 0,
    successfulConnections: 0,
    failedConnectionAttempts: 0,
    rendezvousAttempts: 0,
    rendezvousSuccesses: 0,
    rendezvousFailures: 0,
  },
  signalingEndpointUrl: null,
  signalingEndpointLabel: null,
  signalingEndpointId: null,
  transportFallbacks: 0,
  lastTransportFallbackAt: null,
  transports: [],
});

const EMPTY_HEALTH_SUMMARY = Object.freeze({
  total: 0,
  online: 0,
  offline: 0,
  avgSpeed: 0,
  avgTrust: 0,
  healthy: 0,
  degraded: 0,
  stale: 0,
  avgRttMs: 0,
  avgPacketLoss: 0,
  handshakeConfidence: 0,
});

const hasStatsChanged = (previous: P2PStats | null, next: P2PStats): boolean => {
  if (!previous) return true;
  for (const key of Object.keys(next) as (keyof P2PStats)[]) {
    if (next[key] !== previous[key]) {
      return true;
    }
  }
  return false;
};

const DEFAULT_CONTROLS: P2PControlState = {
  autoConnect: true,
  manualAccept: false,
  isolate: false,
  paused: false,
  pauseInbound: false,
  pauseOutbound: false,
};

const CONTROLS_STORAGE_KEY = 'p2p-user-controls';
const SIGNALING_ENDPOINT_STORAGE_KEY = 'p2p-signaling-endpoint-id';
const TRANSPORT_SWITCH_WINDOW_MS = 60_000;

const loadControlsFromStorage = (): P2PControlState => {
  if (typeof window === 'undefined') {
    return DEFAULT_CONTROLS;
  }
  try {
    const stored = window.localStorage.getItem(CONTROLS_STORAGE_KEY);
    if (!stored) {
      return DEFAULT_CONTROLS;
    }
    const parsed = JSON.parse(stored) as Partial<P2PControlState> | null;
    if (!parsed || typeof parsed !== 'object') {
      return DEFAULT_CONTROLS;
    }
    return {
      ...DEFAULT_CONTROLS,
      ...parsed,
    };
  } catch (error) {
    console.warn('[useP2P] Failed to load controls from storage', error);
    return DEFAULT_CONTROLS;
  }
};

const persistControlsToStorage = (controls: P2PControlState): void => {
  if (typeof window === 'undefined') {
    return;
  }
  try {
    window.localStorage.setItem(CONTROLS_STORAGE_KEY, JSON.stringify(controls));
  } catch (error) {
    console.warn('[useP2P] Failed to persist controls to storage', error);
  }
};

const loadStoredSignalingEndpointId = (): string | null => {
  if (typeof window === 'undefined') {
    return null;
  }
  try {
    const stored = window.localStorage.getItem(SIGNALING_ENDPOINT_STORAGE_KEY);
    return stored && stored.length > 0 ? stored : null;
  } catch (error) {
    console.warn('[useP2P] Failed to read stored signaling endpoint preference', error);
    return null;
  }
};

const persistSignalingEndpointId = (id: string | null): void => {
  if (typeof window === 'undefined' || !id) {
    return;
  }
  try {
    window.localStorage.setItem(SIGNALING_ENDPOINT_STORAGE_KEY, id);
  } catch (error) {
    console.warn('[useP2P] Failed to persist signaling endpoint preference', error);
  }
};

const sanitizeEndpointDefinition = (
  value: unknown,
  index: number
): PeerJSSignalingConfiguration['endpoints'][number] | null => {
  if (!value || typeof value !== 'object') {
    return null;
  }
  const record = value as Record<string, unknown>;
  const rawHost = typeof record.host === 'string' ? record.host.trim() : '';
  if (!rawHost) {
    return null;
  }

  const normalizeBoolean = (input: unknown, fallback: boolean): boolean => {
    if (typeof input === 'boolean') {
      return input;
    }
    if (typeof input === 'string') {
      const normalized = input.trim().toLowerCase();
      if (normalized === 'true') return true;
      if (normalized === 'false') return false;
    }
    return fallback;
  };

  const secure = normalizeBoolean(record.secure, true);
  const rawPort = typeof record.port === 'number' ? record.port : Number.parseInt(String(record.port ?? ''), 10);
  const port = Number.isFinite(rawPort) ? rawPort : secure ? 443 : 80;
  const path = typeof record.path === 'string' ? record.path : undefined;
  const label = typeof record.label === 'string' ? record.label : undefined;
  const id = typeof record.id === 'string' ? record.id : undefined;

  return {
    host: rawHost,
    port,
    secure,
    path,
    label,
    id: id ?? undefined,
  };
};

const loadSignalingConfigFromEnvironment = (): PeerJSSignalingConfiguration => {
  const base = createDefaultPeerJSSignalingConfig();
  const config: PeerJSSignalingConfiguration = {
    endpoints: [...base.endpoints],
    iceServers: base.iceServers ? [...base.iceServers] : undefined,
    attemptsPerEndpoint: base.attemptsPerEndpoint,
  };

  const envAttempts = import.meta.env?.VITE_PEERJS_ATTEMPTS_PER_ENDPOINT as string | undefined;
  if (envAttempts) {
    const parsed = Number.parseInt(envAttempts, 10);
    if (!Number.isNaN(parsed) && parsed > 0) {
      config.attemptsPerEndpoint = parsed;
    }
  }

  const rawEndpoints = import.meta.env?.VITE_PEERJS_ENDPOINTS as string | undefined;
  if (rawEndpoints) {
    try {
      const parsed = JSON.parse(rawEndpoints);
      const list = Array.isArray(parsed) ? parsed : [parsed];
      const sanitized = list
        .map((value, index) => sanitizeEndpointDefinition(value, index))
        .filter((value): value is PeerJSSignalingConfiguration['endpoints'][number] => Boolean(value));
      if (sanitized.length > 0) {
        config.endpoints = sanitized;
      }
    } catch (error) {
      console.warn('[useP2P] Failed to parse VITE_PEERJS_ENDPOINTS:', error);
      recordP2PDiagnostic({
        level: 'warn',
        source: 'useP2P',
        code: 'env-endpoints-parse-error',
        message: 'Failed to parse VITE_PEERJS_ENDPOINTS',
        context: { error: error instanceof Error ? error.message : String(error) }
      });
    }
  } else {
    const envHost = import.meta.env?.VITE_PEERJS_HOST as string | undefined;
    if (envHost) {
      const envLabel = import.meta.env?.VITE_PEERJS_LABEL as string | undefined;
      const envPortValue = import.meta.env?.VITE_PEERJS_PORT as string | undefined;
      const envSecure = import.meta.env?.VITE_PEERJS_SECURE as string | undefined;
      const envPath = import.meta.env?.VITE_PEERJS_PATH as string | undefined;
      const secure = envSecure ? envSecure.toLowerCase() !== 'false' : true;
      const port = envPortValue ? Number.parseInt(envPortValue, 10) : secure ? 443 : 80;
      const resolvedPort = Number.isFinite(port) ? port : secure ? 443 : 80;
      config.endpoints = [
        {
          id: 'env-primary',
          label: envLabel,
          host: envHost,
          port: resolvedPort,
          secure,
          path: envPath,
        },
        ...config.endpoints,
      ];
    }
  }

  const rawIceServers = import.meta.env?.VITE_PEERJS_ICE_SERVERS as string | undefined;
  if (rawIceServers) {
    try {
      const parsed = JSON.parse(rawIceServers);
      if (Array.isArray(parsed) && parsed.length > 0) {
        config.iceServers = parsed as RTCIceServer[];
      }
    } catch (error) {
      console.warn('[useP2P] Failed to parse VITE_PEERJS_ICE_SERVERS:', error);
      recordP2PDiagnostic({
        level: 'warn',
        source: 'useP2P',
        code: 'env-ice-parse-error',
        message: 'Failed to parse VITE_PEERJS_ICE_SERVERS',
        context: { error: error instanceof Error ? error.message : String(error) }
      });
    }
  }

  return config;
};

/** The person wants the network on: they enabled it and have not disconnected since. */
const getStoredP2PPreference = (): boolean => loadConnectionState().enabled;

// The one connection toast we keep: "Connected to the mesh", shown once per
// session when the first real peer link opens. Signaling coming online is not
// a connection, and later peers joining or a link dropping and recovering stay
// silent. Turning P2P off and on again re-arms it.
let meshConnectedAnnounced = false;
export function noteMeshPeerCount(connectedPeers: number): void {
  if (connectedPeers <= 0 || meshConnectedAnnounced) return;
  meshConnectedAnnounced = true;
  import('sonner').then(({ toast }) => {
    toast.success('Connected to the mesh', { id: 'p2p-connected', duration: 3000 });
  });
}
export function resetMeshConnectedNotice(): void {
  meshConnectedAnnounced = false;
}

/**
 * The SWARM mesh keeps its own block set; a full block from anywhere in the
 * app (Brain chat, connections manager) must reach it so the node's
 * connection is refused and its content is no longer supported.
 */
function applyNodeBlocksToMesh(previous: BlocklistEntry[], next: BlocklistEntry[], silent = false): void {
  const { added, removed } = diffNodeBlocks(previous, next);
  if (!added.length && !removed.length) return;
  try {
    const mesh = getSwarmMeshStandalone();
    for (const id of added) if (!mesh.isBlocked(id)) mesh.blockPeer(id, { silent });
    for (const id of removed) mesh.unblockPeer(id);
  } catch (err) {
    console.warn('[useP2P] Failed to apply node blocks to the mesh', err);
  }
}

export function useP2P() {
  // Single source of auth truth — see src/hooks/useAuthReady.ts. Guarantees
  // every effect below sees the resolved user on the same render tick.
  const { user: readyUser, isReady: authIsReady } = useAuthReady();
  const [stats, setStats] = useState<P2PStats>(() => createOfflineStats());
  const [libraryRevision, setLibraryRevision] = useState(0);
  const [isEnabled, setIsEnabled] = useState(false);
  const [isConnecting, setIsConnecting] = useState(false);
  // Refs mirror state to break dependency cycles in effects
  const isEnabledRef = useRef(false);
  const isConnectingRef = useRef(false);
  // Only an instance that actually runs the mesh may announce it.
  useEffect(() => {
    if (isEnabled) noteMeshPeerCount(stats.connectedPeers);
  }, [isEnabled, stats.connectedPeers]);
  const rendezvousConfig = useMemo(() => loadRendezvousConfig(), []);
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const statsListenersRef = useRef(new Set<(value: P2PStats) => void>());
  const lastEmittedStatsRef = useRef<P2PStats | null>(null);
  const pendingPeersUnsubscribeRef = useRef<(() => void) | null>(null);
  const standalonePeersUnsubscribeRef = useRef<(() => void) | null>(null);
  const controlStateUnsubscribeRef = useRef<(() => void) | null>(null);
  const controlResumeUnsubscribeRef = useRef<(() => void) | null>(null);
  const swarmPhaseUnsubRef = useRef<(() => void) | null>(null);
  const [controls, setControls] = useState<P2PControlState>(() => loadControlsFromStorage());
  const wasEnabledBeforePauseRef = useRef(false);
  const [blocklist, setBlocklist] = useState<BlocklistEntry[]>(() => {
    const snapshot = getBlockPersistenceSnapshot();
    return snapshot.entries.length > 0 ? snapshot.entries : [];
  });
  const blockedPeers = useMemo(() => deriveBlockedPeerIds(blocklist), [blocklist]);
  const outboundBlockedPeers = useMemo(() => deriveOutboundBlockedPeerIds(blocklist), [blocklist]);
  const blockedPeerSet = useMemo(() => new Set([...blockedPeers, ...outboundBlockedPeers]), [blockedPeers, outboundBlockedPeers]);
  const [controlResumes, setControlResumes] = useState<ControlResumeTargets>({});
  const [pendingPeers, setPendingPeers] = useState<PendingPeer[]>([]);
  const diagnosticsStore = useMemo(() => getP2PDiagnostics(), []);
  const [diagnosticEvents, setDiagnosticEvents] = useState<P2PDiagnosticEvent[]>(() => diagnosticsStore.getEvents());
  const [activeSignalingEndpoint, setActiveSignalingEndpoint] = useState<PeerJSEndpoint | null>(null);
  const signalingEndpointUnsubscribeRef = useRef<(() => void) | null>(null);
  const [rendezvousDisabledReason, setRendezvousDisabledReason] = useState<'capability' | 'failure' | null>(null);
  const [featureFlags, setFeatureFlagsState] = useState<FeatureFlags>(() => getFeatureFlags());
  const [connectionState, setConnectionState] = useState(() => loadConnectionState());
  const previousTransportStatesRef = useRef<Record<P2PTransportKey, TransportStateValue | null>>({
    peerjs: null,
    webtorrent: null,
    gun: null,
    integrated: null,
  });
  const autoSwitchCycleRef = useRef<{ count: number; startedAt: number | null; bothNotified: boolean }>({
    count: 0,
    startedAt: null,
    bothNotified: false,
  });

  useEffect(() => {
    const unsubscribe = subscribeToFeatureFlags((flags) => {
      setFeatureFlagsState(flags);
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    return subscribeToConnectionState((state) => {
      setConnectionState(state);
    });
  }, []);

  useEffect(() => {
    if (isEnabled) {
      return;
    }
    previousTransportStatesRef.current = {
      peerjs: null,
      webtorrent: null,
      gun: null,
      integrated: null,
    };
    autoSwitchCycleRef.current.count = 0;
    autoSwitchCycleRef.current.startedAt = null;
    autoSwitchCycleRef.current.bothNotified = false;
  }, [isEnabled]);
  const lastRendezvousNoticeRef = useRef<string | null>(null);

  const [isRendezvousMeshEnabled, setIsRendezvousMeshEnabled] = useState<boolean>(() => {
    if (typeof window === 'undefined') {
      return true;
    }
    try {
      const stored = window.localStorage.getItem('p2p-rendezvous-mesh');
      if (stored === null) {
        return true;
      }
      return stored === 'true';
    } catch (error) {
      console.warn('[useP2P] Failed to read rendezvous mesh flag:', error);
      return true;
    }
  });

  const persistRendezvousFlag = useCallback((value: boolean) => {
    if (typeof window === 'undefined') {
      return;
    }
    try {
      window.localStorage.setItem('p2p-rendezvous-mesh', value ? 'true' : 'false');
    } catch (error) {
      console.warn('[useP2P] Failed to persist rendezvous mesh flag:', error);
    }
  }, []);

  const persistControls = useCallback((value: P2PControlState) => {
    persistControlsToStorage(value);
  }, []);

  useEffect(() => {
    let cancelled = false;
    loadPersistentBlocklist()
      .then((entries) => {
        if (cancelled) {
          return;
        }
        setBlocklist(entries);
        if (p2pManager) {
          p2pManager.setBlockedPeers(deriveBlockedPeerIds(entries));
        }
        applyNodeBlocksToMesh([], entries, true);
      })
      .catch((error) => {
        console.warn('[useP2P] Failed to load persistent blocklist', error);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Blocks from the member's other device are in storage already: show them, and tell the mesh.
  useEffect(() => {
    const follow = (event: Event) => {
      const { lifted } = (event as CustomEvent<{ lifted: string[] }>).detail;
      for (const id of lifted) getSwarmMeshStandalone().unblockPeer(id, { silent: true });
      void loadPersistentBlocklist().then((entries) => {
        setBlocklist(entries);
        p2pManager?.setBlockedPeers(deriveBlockedPeerIds(entries));
        applyNodeBlocksToMesh([], entries, true);
      });
    };
    window.addEventListener(NODE_BLOCKS_EVENT, follow);
    return () => window.removeEventListener(NODE_BLOCKS_EVENT, follow);
  }, []);
  useEffect(() => {
    if (readyUser?.id && !isGuestUser(readyUser)) void applyNodeBlocks(readyUser.id);
  }, [readyUser]);

  const syncBlocklist = useCallback((updater: (previous: BlocklistEntry[]) => BlocklistEntry[]) => {
    setBlocklist((previous) => {
      const next = updater(previous);
      void persistBlocklistEntries(next);
      if (p2pManager) {
        p2pManager.setBlockedPeers(deriveBlockedPeerIds(next));
      }
      applyNodeBlocksToMesh(previous, next);
      return next;
    });
  }, []);

  const applyControlState = useCallback(
    (next: P2PControlState, options?: { flag?: P2PControlFlag; autoResumeMs?: number }) => {
      setControls(next);
      persistControls(next);
      
      // Only update manager if it exists (not in SWARM Mesh mode)
      if (!p2pManager) {
        return;
      }
      
      try {
        if (options?.flag) {
          const flag = options.flag;
          const resumeOptions = options.autoResumeMs ? { autoResumeMs: options.autoResumeMs } : undefined;
          p2pManager.applyControlFlag(flag, next[flag], resumeOptions);
        } else {
          p2pManager.updateControlState(next);
        }
      } catch (error) {
        console.warn('[useP2P] Failed to apply control state:', error);
      }
    },
    [persistControls],
  );

  const enableRendezvousMesh = useCallback(() => {
    setRendezvousDisabledReason(null);
    setIsRendezvousMeshEnabled(true);
    persistRendezvousFlag(true);
    if (p2pManager) {
      void p2pManager.setRendezvousEnabled(true);
    }
  }, [persistRendezvousFlag]);

  const disableRendezvousMesh = useCallback(() => {
    setRendezvousDisabledReason(null);
    setIsRendezvousMeshEnabled(false);
    persistRendezvousFlag(false);
    if (p2pManager) {
      void p2pManager.setRendezvousEnabled(false);
    }
  }, [persistRendezvousFlag]);

  const setRendezvousMeshEnabled = useCallback(
    (value: boolean) => {
      if (value) {
        enableRendezvousMesh();
      } else {
        disableRendezvousMesh();
      }
    },
    [disableRendezvousMesh, enableRendezvousMesh]
  );

  const enableP2PInternal = useCallback(async () => {
    // Prevent duplicate enable calls — use refs + module guard
    if (sessionEnabled || isConnectingRef.current) {
      console.log('[useP2P] Already enabled/connecting, skipping duplicate enable call');
      return;
    }
    
    if (isEnabledRef.current && p2pManager) {
      console.log('[useP2P] P2P already enabled, skipping duplicate enable call');
      return;
    }
    
    diagnosticsStore.clear();
    setDiagnosticEvents([]);
    recordP2PDiagnostic({
      level: 'info',
      source: 'useP2P',
      code: 'enable-requested',
      message: 'P2P enablement requested'
    });
    if (typeof window === 'undefined') {
      console.warn('[useP2P] ⚠️ Cannot enable P2P outside of a browser environment');
      recordP2PDiagnostic({
        level: 'warn',
        source: 'useP2P',
        code: 'enable-window-missing',
        message: 'Window object unavailable during enable request'
      });
      return;
    }

    if (typeof navigator === 'undefined') {
      console.warn('[useP2P] ⚠️ Navigator API unavailable; skipping P2P enablement');
      recordP2PDiagnostic({
        level: 'warn',
        source: 'useP2P',
        code: 'enable-navigator-missing',
        message: 'Navigator API unavailable during enable request'
      });
      return;
    }

    if (p2pManager) {
      console.log('[useP2P] ⚠️ P2P already enabled, forcing restart...');
      recordP2PDiagnostic({
        level: 'info',
        source: 'useP2P',
        code: 'enable-force-restart',
        message: 'Existing P2P manager detected; restarting'
      });
      pendingPeersUnsubscribeRef.current?.();
      pendingPeersUnsubscribeRef.current = null;
      standalonePeersUnsubscribeRef.current?.();
      standalonePeersUnsubscribeRef.current = null;
      signalingEndpointUnsubscribeRef.current?.();
      signalingEndpointUnsubscribeRef.current = null;
      controlStateUnsubscribeRef.current?.();
      controlStateUnsubscribeRef.current = null;
      controlResumeUnsubscribeRef.current?.();
      controlResumeUnsubscribeRef.current = null;
      setActiveSignalingEndpoint(null);
      setControlResumes({});
      p2pManager.stop();
      p2pManager = null;
      setActiveP2PManager(null);
    }

    const user = getCurrentUser();
    if (!user?.id) {
      console.error('[useP2P] ❌ Cannot enable P2P: no user ID');
      recordP2PDiagnostic({
        level: 'error',
        source: 'useP2P',
        code: 'enable-missing-user',
        message: 'Unable to enable P2P because no user is logged in'
      });
      import('sonner').then(({ toast }) => {
        toast.error('Please log in to enable P2P');
      });
      return;
    }

    console.log('[useP2P] 🚀 Enabling P2P for user:', user.id);
    const environmentDetails = {
      userAgent: navigator.userAgent,
      webRTC: 'RTCPeerConnection' in window,
      indexedDB: 'indexedDB' in window,
    };

    console.log('[useP2P] 📊 Browser environment:', environmentDetails);
    recordP2PDiagnostic({
      level: 'info',
      source: 'useP2P',
      code: 'enable-environment',
      message: 'Captured browser capabilities for P2P enablement',
      context: environmentDetails
    });
    
    setIsConnecting(true);
    isConnectingRef.current = true;

    try {
      const connState = loadConnectionState();
      const useMeshMode = connState.mode === 'swarm';

      // Keep runtime flag aligned with unified connection mode
      if (getFeatureFlags().swarmMeshMode !== useMeshMode) {
        setFeatureFlag('swarmMeshMode', useMeshMode);
      }

      if (useMeshMode) {
        console.log('[useP2P] 🌐 Initializing SWARM Mesh mode');

        // ═══════════════════════════════════════════════════════════════
        // SWARM MESH — Standalone handles PeerJS + Cascade Connect.
        // The swarmMesh.standalone.ts is the single source of truth.
        // ═══════════════════════════════════════════════════════════════
        const sm = getSwarmMeshStandalone();
        const phase = sm.getPhase();
        if (phase === 'connecting' || phase === 'reconnecting') {
          // Wedged from a previous session — force a clean restart so the
          // toggle actually does something on Chrome.
          console.log('[useP2P] 🔄 SWARM wedged in', phase, '— stopping before restart');
          sm.stop();
        }
        if (sm.getPhase() !== 'online') {
          console.log('[useP2P] 🌱 Starting SWARM standalone (cascade connect, dev bootstrap)');
          void sm.start();
        }

        setIsEnabled(true);
        isEnabledRef.current = true;
        sessionEnabled = true;
        // Keep "connecting" until phase actually resolves — phase listener below clears it.
        const initiallyOnline = sm.getPhase() === 'online';
        setIsConnecting(!initiallyOnline);
        isConnectingRef.current = !initiallyOnline;
        setCurrentUserId(user.id);
        updateConnectionState({ enabled: true, lastConnectedAt: Date.now() });

        // Immediately populate stats from swarm standalone
        const smStats = sm.getStats();
        setStats(prev => ({
          ...prev,
          status: smStats.phase === 'online' ? 'online' as P2PStatus : 'offline' as P2PStatus,
          connectedPeers: smStats.connectedPeers,
          networkContent: smStats.contentItems,
          localContent: 0,
        }));

        // Mirror SWARM phase + peer count into hook state so the UI counter ticks.
        try { swarmPhaseUnsubRef.current?.(); } catch { /* ignore */ }
        // Open in another tab: this one isn't connecting, and says so (OtherTabBanner).
        const settleElsewhere = () => {
          if (!sm.isInAnotherTab()) return;
          setIsConnecting(false);
          isConnectingRef.current = false;
        };
        const unsubscribeTab = sm.onTabChange(settleElsewhere);
        settleElsewhere();
        const unsubscribePhase = sm.onPhaseChange((nextPhase) => {
          const live = sm.getStats();
          setStats(prev => ({
            ...prev,
            status: nextPhase === 'online' ? 'online' as P2PStatus : 'offline' as P2PStatus,
            connectedPeers: live.connectedPeers,
            networkContent: live.contentItems,
          }));
          if (nextPhase === 'online' || nextPhase === 'failed' || nextPhase === 'off') {
            setIsConnecting(false);
            isConnectingRef.current = false;
          } else if (nextPhase === 'connecting' || nextPhase === 'reconnecting') {
            setIsConnecting(true);
            isConnectingRef.current = true;
          }
        });
        swarmPhaseUnsubRef.current = () => { unsubscribePhase(); unsubscribeTab(); };
        standalonePeersUnsubscribeRef.current?.();
        const unsubscribePeers = sm.onPeersChange(() => {
          const live = sm.getStats();
          setStats(prev => ({
            ...prev,
            status: live.phase === 'online' ? 'online' as P2PStatus : live.phase === 'connecting' || live.phase === 'reconnecting' ? 'connecting' as P2PStatus : 'offline' as P2PStatus,
            connectedPeers: live.connectedPeers,
          }));
        });

        const unsubscribeLibrary = sm.onLibraryChange((library) => {
          setLibraryRevision(revision => revision + 1);
          setStats(prev => ({ ...prev, discoveredPeers: library.length }));
        });
        standalonePeersUnsubscribeRef.current = () => {
          unsubscribePeers();
          unsubscribeLibrary();
        };

        return;
      }

      // ═══════════════════════════════════════════════════════════════
      // BUILDER MODE — Standalone handles PeerJS. No legacy manager.
      // The builderMode.standalone.ts is the single source of truth.
      // ═══════════════════════════════════════════════════════════════
      if (connState.mode === 'builder') {
        console.log('[useP2P] 🔧 Builder Mode — standalone handles connections, skipping legacy manager');
        setIsEnabled(true);
        isEnabledRef.current = true;
        sessionEnabled = true;
        setIsConnecting(false);
        isConnectingRef.current = false;
        setCurrentUserId(user.id);
        updateConnectionState({ enabled: true, lastConnectedAt: Date.now() });

        // Immediately populate stats from builder standalone
        const bm = getStandaloneBuilderMode();
        const bmStats = bm.getStats();
        setStats(prev => ({
          ...prev,
          status: bmStats.phase === 'online' ? 'online' as P2PStatus : 'offline' as P2PStatus,
          connectedPeers: bmStats.connectedPeers,
          networkContent: bmStats.contentItems,
          localContent: 0,
        }));
        try { swarmPhaseUnsubRef.current?.(); } catch { /* ignore */ }
        swarmPhaseUnsubRef.current = bm.onPhaseChange((nextPhase) => {
          const live = bm.getStats();
          setStats(prev => ({
            ...prev,
            status: nextPhase === 'online' ? 'online' as P2PStatus : nextPhase === 'connecting' || nextPhase === 'reconnecting' ? 'connecting' as P2PStatus : 'offline' as P2PStatus,
            connectedPeers: live.connectedPeers,
            networkContent: live.contentItems,
          }));
          if (nextPhase === 'online' || nextPhase === 'failed' || nextPhase === 'off') {
            setIsConnecting(false);
            isConnectingRef.current = false;
          } else if (nextPhase === 'connecting' || nextPhase === 'reconnecting') {
            setIsConnecting(true);
            isConnectingRef.current = true;
          }
        });
        standalonePeersUnsubscribeRef.current?.();
        standalonePeersUnsubscribeRef.current = bm.onPeersChange(() => {
          const live = bm.getStats();
          setStats(prev => ({
            ...prev,
            status: live.phase === 'online' ? 'online' as P2PStatus : live.phase === 'connecting' || live.phase === 'reconnecting' ? 'connecting' as P2PStatus : 'offline' as P2PStatus,
            connectedPeers: live.connectedPeers,
          }));
        });

        return;
      }

      // Legacy P2PManager mode
      const signalingConfig = loadSignalingConfigFromEnvironment();
      const storedEndpointId = loadStoredSignalingEndpointId();
      if (storedEndpointId) {
        signalingConfig.preferredEndpointId = storedEndpointId;
      }

      recordP2PDiagnostic({
        level: 'info',
        source: 'useP2P',
        code: 'signaling-config-resolved',
        message: 'Resolved PeerJS signaling configuration',
        context: {
          attemptsPerEndpoint: signalingConfig.attemptsPerEndpoint,
          preferredEndpointId: signalingConfig.preferredEndpointId ?? null,
          endpoints: signalingConfig.endpoints.map((endpoint, index) => ({
            index,
            id: endpoint.id ?? null,
            label: endpoint.label ?? null,
            host: endpoint.host,
            port: endpoint.port,
            secure: endpoint.secure,
            path: endpoint.path ?? '/',
          })),
        },
      });

      p2pManager = new P2PManager(user.id, {
        rendezvous: {
          enabled: isRendezvousMeshEnabled,
          config: rendezvousConfig
        },
        controls,
        signaling: signalingConfig,
      });
      setActiveP2PManager(p2pManager);

      controlStateUnsubscribeRef.current = p2pManager.subscribeToControlState((state) => {
        setControls(state);
      });
      controlResumeUnsubscribeRef.current = p2pManager.subscribeToControlResumes((targets) => {
        setControlResumes(targets);
      });
      p2pManager.setBlockedPeers(blockedPeers);
      await p2pManager.start();
      // Guard against race condition: p2pManager may have been nulled
      // by a concurrent disable/re-enable during the async start()
      if (!p2pManager) {
        console.warn('[useP2P] P2P manager was nulled during start(); aborting');
        setIsConnecting(false);
        return;
      }
      p2pManager.updateControlState(controls);
      setIsEnabled(true);
      isEnabledRef.current = true;
      sessionEnabled = true;
      setIsConnecting(false);
      isConnectingRef.current = false;
      setCurrentUserId(user.id);

      signalingEndpointUnsubscribeRef.current = p2pManager.subscribeToSignalingEndpoint((endpoint) => {
        setActiveSignalingEndpoint(endpoint);
        if (endpoint) {
          persistSignalingEndpointId(endpoint.id);
        }
      });

      // Get initial stats immediately
      const initialStats = p2pManager.getStats();
      console.log('[useP2P] ✅ P2P enabled! Initial stats:', initialStats);
      recordP2PDiagnostic({
        level: 'info',
        source: 'useP2P',
        code: 'enable-success',
        message: 'P2P manager enabled successfully',
        context: initialStats as unknown as Record<string, unknown>
      });
      setStats(initialStats);
      setPendingPeers(p2pManager.getPendingPeers());
      pendingPeersUnsubscribeRef.current = p2pManager.subscribeToPendingPeers((peers) => {
        setPendingPeers(peers);
      });

      const initialEndpoint = p2pManager.getActiveSignalingEndpoint();
      setActiveSignalingEndpoint(initialEndpoint);
      if (initialEndpoint) {
        persistSignalingEndpointId(initialEndpoint.id);
      }

      void notifyAchievements({
        type: 'p2p:connected',
        userId: user.id,
        stats: initialStats,
      });

      // Listen for new comments to broadcast
      const handleCommentCreated = (event: Event) => {
        const detail = (event as CustomEvent<{ comment: Comment }>).detail;
        if (detail?.comment) {
          p2pManager?.broadcastComment(detail.comment);
        }
      };
      window.addEventListener('p2p-comment-created', handleCommentCreated);

      // Cleanup on disable
      const cleanup = () => {
        window.removeEventListener('p2p-comment-created', handleCommentCreated);
      };
      
      // Store cleanup reference
      p2pManager.setCommentCleanup(cleanup);

      // Store preference
      updateConnectionState({ enabled: true, lastConnectedAt: Date.now() });

    } catch (error) {
      console.error('[useP2P] ❌ Failed to enable P2P:', error);
      recordP2PDiagnostic({
        level: 'error',
        source: 'useP2P',
        code: 'enable-failed',
        message: error instanceof Error ? error.message : 'Unknown enable failure'
      });
      p2pManager = null;
      setActiveP2PManager(null);
      setIsEnabled(false);
      isEnabledRef.current = false;
      setIsConnecting(false);
      isConnectingRef.current = false;
      setStats(createOfflineStats());
      setActiveSignalingEndpoint(null);
      pendingPeersUnsubscribeRef.current?.();
      pendingPeersUnsubscribeRef.current = null;
      standalonePeersUnsubscribeRef.current?.();
      standalonePeersUnsubscribeRef.current = null;
      signalingEndpointUnsubscribeRef.current?.();
      signalingEndpointUnsubscribeRef.current = null;
      setPendingPeers([]);
      updateConnectionState({ enabled: false });

      // Signaling timeouts are routine on boot and retry on their own; the
      // P2P status light already shows the node as offline. Only surface
      // failures the user can act on.
      const errorMessage = error instanceof Error ? error.message : 'Unknown error';
      if (!errorMessage.includes('timeout') && !errorMessage.includes('unavailable')) import('sonner').then(({ toast }) => {
        if (errorMessage.includes('Network error')) {
          toast.error('Network error. Please check your internet connection.', {
            id: 'p2p-network-error',
            duration: 5000
          });
        } else {
          toast.error(`P2P connection failed: ${errorMessage}`, {
            id: 'p2p-connection-error',
            duration: 5000
          });
        }
      });
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [blockedPeers, controls, diagnosticsStore, isRendezvousMeshEnabled, rendezvousConfig]);

  // Public enable wrapper — every caller (auth-ready effect, `user-login`
  // listener, manual toggle, swarm-off recovery) awaits the same in-flight
  // promise. Removes the race where two concurrent enables both passed the
  // `sessionEnabled`/`isConnectingRef` checks before the first reached the
  // p2pManager assignment block.
  const enableP2P = useCallback(async (): Promise<void> => {
    if (inflightEnable) {
      return inflightEnable;
    }
    inflightEnable = enableP2PInternal()
      .finally(() => {
        inflightEnable = null;
      });
    return inflightEnable;
  }, [enableP2PInternal]);

  const disable = useCallback((options: { persistPreference?: boolean } = {}) => {
    const { persistPreference = true } = options;

    if (!p2pManager) {
      console.log('[useP2P] P2P already disabled');
      recordP2PDiagnostic({
        level: 'info',
        source: 'useP2P',
        code: 'disable-noop',
        message: 'Disable requested but manager not running'
      });
    } else {
      if (p2pManager) {
        console.log('[useP2P] Disabling P2P...');
        recordP2PDiagnostic({
          level: 'info',
          source: 'useP2P',
          code: 'disable-requested',
          message: 'Stopping active P2P manager'
        });
        // Cleanup comment listener
        p2pManager.runCommentCleanup();
        p2pManager.stop();
        p2pManager = null;
        setActiveP2PManager(null);
      }
    }
    // Always stop the standalone engines — in SWARM mode (the default) the
    // legacy p2pManager is null but the swarm singleton is the real engine.
    // Without this, "disable" was a no-op for SWARM users and the toggle
    // never recovered on Chrome.
    try { getSwarmMeshStandalone().stop(); } catch (err) { console.warn('[useP2P] swarm stop failed', err); }
    try { getStandaloneBuilderMode().stop(); } catch (err) { console.warn('[useP2P] builder stop failed', err); }
    try { swarmPhaseUnsubRef.current?.(); } catch { /* ignore */ }
    swarmPhaseUnsubRef.current = null;
    pendingPeersUnsubscribeRef.current?.();
    pendingPeersUnsubscribeRef.current = null;
    standalonePeersUnsubscribeRef.current?.();
    standalonePeersUnsubscribeRef.current = null;
    signalingEndpointUnsubscribeRef.current?.();
    signalingEndpointUnsubscribeRef.current = null;
    controlStateUnsubscribeRef.current?.();
    controlStateUnsubscribeRef.current = null;
    controlResumeUnsubscribeRef.current?.();
    controlResumeUnsubscribeRef.current = null;
    setIsEnabled(false);
    isEnabledRef.current = false;
    sessionEnabled = false;
    setIsConnecting(false);
    isConnectingRef.current = false;
    setStats(createOfflineStats());
    setCurrentUserId(null);
    lastEmittedStatsRef.current = null;
    setPendingPeers([]);
    setActiveSignalingEndpoint(null);
    setControlResumes({});
    recordP2PDiagnostic({
      level: 'info',
      source: 'useP2P',
      code: 'disable-complete',
      message: 'P2P networking disabled'
    });

    resetMeshConnectedNotice();

    // Store preference via unified state
    if (persistPreference && typeof window !== 'undefined') {
      wasEnabledBeforePauseRef.current = false;
      updateConnectionState({ enabled: false, turnedOffAt: Date.now(), resumeAt: null });
    }
  }, []);

  // Turned off or paused in another tab: this one is off too, and its controls say so.
  useEffect(() => {
    if ((connectionState.enabled && !connectionState.turnedOffAt) || !isEnabledRef.current) return;
    disable({ persistPreference: false });
  }, [connectionState.enabled, connectionState.turnedOffAt, disable]);

  // Auto-enable, gated on auth readiness + the unified connection-state store.
  // This closes the missed-trigger race where auth restored first, the effect
  // bailed on connState.enabled=false, then Auth flipped enabled=true later.
  useEffect(() => {
    if (!authIsReady) return;
    if (!readyUser?.id) return;

    if (!connectionState.enabled) return;
    // Paused: stays off, across reloads, until the person resumes or connects.
    if (connectionState.turnedOffAt) return;

    const swarmOff = connectionState.mode === 'swarm'
      && getSwarmMeshStandalone().getPhase() === 'off';
    const swarmFailed = connectionState.mode === 'swarm'
      && getSwarmMeshStandalone().getPhase() === 'failed';
    const needsRecovery = swarmOff || swarmFailed;
    if ((sessionEnabled || isConnectingRef.current || isEnabledRef.current) && !needsRecovery) {
      return;
    }
    if (needsRecovery) {
      sessionEnabled = false;
      isEnabledRef.current = false;
    }

    const flags = getFeatureFlags();
    const expectedSwarm = connectionState.mode === 'swarm';
    if (flags.swarmMeshMode !== expectedSwarm) {
      setFeatureFlag('swarmMeshMode', expectedSwarm);
    }

    // Loading priority controls how eagerly we auto-enable P2P.
    // - p2p:    immediate (recommended for linked servers)
    // - gaming: immediate (existing behaviour)
    // - social: defer to idle so local content paints first
    const priority = getLoadingPriority();
    if (priority === 'social') {
      const run = () => { void enableP2P(); };
      if (typeof requestIdleCallback === 'function') {
        const id = requestIdleCallback(run, { timeout: 3000 });
        return () => { try { cancelIdleCallback(id); } catch { /* ignore */ } };
      }
      const timer = setTimeout(run, 1500);
      return () => clearTimeout(timer);
    }
    void enableP2P();
  }, [authIsReady, readyUser?.id, connectionState.enabled, connectionState.turnedOffAt, connectionState.mode, enableP2P]);

  useEffect(() => {
    const handleLogout = () => {
      disable({ persistPreference: false });
    };

    window.addEventListener("user-logout", handleLogout);

    return () => {
      window.removeEventListener("user-logout", handleLogout);
    };
  }, [disable]);

  useEffect(() => {
    // Update stats periodically when enabled
    if (isEnabled && p2pManager) {
      // Count local + total posts from IndexedDB for stable per-user and network counts
      const postCountsRef = { local: -1, total: -1 }; // -1 = not yet loaded
      const countUserPosts = async () => {
        try {
          const userId = getCurrentUser()?.id;
          if (!userId) return;
          const db = await new Promise<IDBDatabase>((resolve, reject) => {
            const req = indexedDB.open(APP_DB_NAME);
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
          });
          if (db.objectStoreNames.contains('posts')) {
            const tx = db.transaction('posts', 'readonly');
            const allPosts = await new Promise<any[]>((resolve, reject) => {
              const req = tx.objectStore('posts').getAll();
              req.onsuccess = () => resolve(req.result || []);
              req.onerror = () => reject(req.error);
            });
            postCountsRef.local = allPosts.filter((p: any) => p.author === userId).length;
            postCountsRef.total = allPosts.length;
            db.close();
          } else {
            db.close();
          }
        } catch { /* ignore */ }
      };

      // Await initial count before starting interval
      let intervalId: ReturnType<typeof setInterval> | null = null;
      let cancelled = false;

      countUserPosts().then(() => {
        if (cancelled) return;
        intervalId = setInterval(() => {
          void countUserPosts();
          const localCount = postCountsRef.local >= 0 ? postCountsRef.local : 0;
          const totalCount = postCountsRef.total >= 0 ? postCountsRef.total : 0;
          if (p2pManager) {
            const managerStats = p2pManager.getStats();
            setStats(prev => ({
              ...prev,
              ...managerStats,
              localContent: localCount,
              networkContent: totalCount,
            }));
          }
        }, 10_000);
      });

      return () => {
        cancelled = true;
        if (intervalId) clearInterval(intervalId);
      };
    }

    // Standalone mode — pull peer count from the active standalone for stats display
    if (isEnabled) {
      const connState = loadConnectionState();
      if (connState.mode === 'builder' || connState.mode === 'swarm') {
        let cancelled = false;
        let intervalId: ReturnType<typeof setInterval> | null = null;
        const postCountsRef = { local: -1, total: -1 };
        const countUserPosts = async () => {
          try {
            const userId = getCurrentUser()?.id;
            if (!userId) return;
            const db = await new Promise<IDBDatabase>((resolve, reject) => {
              const req = indexedDB.open(APP_DB_NAME);
              req.onsuccess = () => resolve(req.result);
              req.onerror = () => reject(req.error);
            });
            if (db.objectStoreNames.contains('posts')) {
              const tx = db.transaction('posts', 'readonly');
              const allPosts = await new Promise<any[]>((resolve, reject) => {
                const req = tx.objectStore('posts').getAll();
                req.onsuccess = () => resolve(req.result || []);
                req.onerror = () => reject(req.error);
              });
              postCountsRef.local = allPosts.filter((p: any) => p.author === userId).length;
              postCountsRef.total = allPosts.length;
              db.close();
            } else {
              db.close();
            }
          } catch { /* ignore */ }
        };

        countUserPosts().then(() => {
          if (cancelled) return;
          const getStandalone = connState.mode === 'swarm'
            ? () => import('@/lib/p2p/swarmMesh.standalone').then(m => m.getSwarmMeshStandalone())
            : () => import('@/lib/p2p/builderMode.standalone-archived').then(m => m.getStandaloneBuilderMode());

          getStandalone().then((standalone) => {
            if (cancelled) return;
            intervalId = setInterval(() => {
              try {
                void countUserPosts();
                const localCount = postCountsRef.local >= 0 ? postCountsRef.local : 0;
                const totalCount = postCountsRef.total >= 0 ? postCountsRef.total : 0;
                const sStats = standalone.getStats();
                setStats(prev => ({
                  ...prev,
                  status: sStats.phase === 'online' ? 'online' as P2PStatus : sStats.phase === 'connecting' || sStats.phase === 'reconnecting' ? 'connecting' as P2PStatus : 'offline' as P2PStatus,
                  connectedPeers: sStats.connectedPeers,
                  networkContent: totalCount,
                  localContent: localCount,
                }));
              } catch { /* ignore */ }
            }, 10_000);
          }).catch(() => { /* ignore */ });
        });
        return () => { cancelled = true; if (intervalId) clearInterval(intervalId); };
      }
    }
  }, [isEnabled]);

  useEffect(() => {
    if (!isEnabled) {
      return;
    }
    if (!hasStatsChanged(lastEmittedStatsRef.current, stats)) {
      return;
    }
    lastEmittedStatsRef.current = stats;

    statsListenersRef.current.forEach((listener) => {
      try {
        listener(stats);
      } catch (error) {
        console.warn('[useP2P] Stats listener failed', error);
      }
    });

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('p2p:stats-update', { detail: { stats } }));
    }

    if (currentUserId) {
      void notifyAchievements({
        type: 'p2p:stats-update',
        userId: currentUserId,
        stats,
      });
    }
  }, [stats, isEnabled, currentUserId]);

  useEffect(() => {
    return () => {
      try { swarmPhaseUnsubRef.current?.(); } catch { /* ignore */ }
      swarmPhaseUnsubRef.current = null;
      pendingPeersUnsubscribeRef.current?.();
      pendingPeersUnsubscribeRef.current = null;
      standalonePeersUnsubscribeRef.current?.();
      standalonePeersUnsubscribeRef.current = null;
    };
  }, []);

  useEffect(() => {
    const unsubscribe = diagnosticsStore.subscribe((events) => {
      setDiagnosticEvents(events);
    });
    return unsubscribe;
  }, [diagnosticsStore]);

  useEffect(() => {
    if (!isEnabled) {
      return;
    }

    const transports = stats.transports;
    if (!Array.isArray(transports) || transports.length === 0) {
      return;
    }

    const activeMode: P2PTransportKey = featureFlags.integratedTransport ? 'integrated' : 'peerjs';
    const activeTransport = transports.find(
      (transport): transport is P2PTransportStatus => transport.id === activeMode
    );
    const fallbackMode: P2PTransportKey = activeMode === 'peerjs' ? 'integrated' : 'peerjs';

    if (!activeTransport) {
      return;
    }

    const previousState = previousTransportStatesRef.current[activeMode];
    if (previousState === activeTransport.state) {
      return;
    }

    previousTransportStatesRef.current[activeMode] = activeTransport.state;

    if (activeTransport.state === 'active' || activeTransport.state === 'ready') {
      autoSwitchCycleRef.current.count = 0;
      autoSwitchCycleRef.current.startedAt = null;
      autoSwitchCycleRef.current.bothNotified = false;
      return;
    }

    const isFailureState =
      (activeTransport.state === 'error' || activeTransport.state === 'degraded') &&
      activeTransport.connectedPeers === 0;

    if (!isFailureState) {
      return;
    }

    const now = Date.now();
    if (
      autoSwitchCycleRef.current.startedAt === null ||
      now - autoSwitchCycleRef.current.startedAt > TRANSPORT_SWITCH_WINDOW_MS
    ) {
      autoSwitchCycleRef.current.startedAt = now;
      autoSwitchCycleRef.current.count = 0;
      autoSwitchCycleRef.current.bothNotified = false;
    }

    if (autoSwitchCycleRef.current.count >= 2) {
      if (!autoSwitchCycleRef.current.bothNotified) {
        autoSwitchCycleRef.current.bothNotified = true;
        // Silent: retries run in the background and the status light shows it.
      }
      return;
    }

    autoSwitchCycleRef.current.count += 1;
    autoSwitchCycleRef.current.startedAt = autoSwitchCycleRef.current.startedAt ?? now;
    autoSwitchCycleRef.current.bothNotified = false;

    previousTransportStatesRef.current[fallbackMode] = null;

    const nextModeLabel =
      fallbackMode === 'integrated' ? 'Integrated Resilient Transport' : 'PeerJS';
    const currentModeLabel =
      activeMode === 'integrated' ? 'Integrated Resilient Transport' : 'PeerJS';

    const enableIntegrated = activeMode === 'peerjs';
    setFeatureFlag('integratedTransport', enableIntegrated);
    setFeatureFlagsState((flags) => ({
      ...flags,
      integratedTransport: enableIntegrated,
    }));
    console.info(`[useP2P] Switching from ${currentModeLabel} to ${nextModeLabel} after connection failure`);
  }, [featureFlags.integratedTransport, isEnabled, setFeatureFlagsState, stats.transports]);

  useEffect(() => {
    if (diagnosticEvents.length === 0) {
      return;
    }
    const latest = diagnosticEvents[diagnosticEvents.length - 1];
    if (latest.source !== 'rendezvous') {
      return;
    }

    if (latest.code === 'rendezvous-disabled-ed25519') {
      if (lastRendezvousNoticeRef.current === latest.id) {
        return;
      }
      lastRendezvousNoticeRef.current = latest.id;
      setRendezvousDisabledReason('capability');
      if (isRendezvousMeshEnabled) {
        setIsRendezvousMeshEnabled(false);
      }
      persistRendezvousFlag(false);
      // A lasting browser limitation: record it once in Notifications.
      try {
        const noticeKey = 'swarm:notice:rendezvous-ed25519';
        if (!localStorage.getItem(noticeKey)) {
          localStorage.setItem(noticeKey, new Date().toISOString());
          void import('@/lib/notifications').then(({ notifySystem }) => notifySystem({
            type: 'system',
            title: 'Peer discovery is limited in this browser.',
            content: 'It lacks Ed25519 support, so the rendezvous mesh is off and only bootstrap peers are used. Updating your browser turns it back on.',
          }));
        }
      } catch { /* storage unavailable */ }
    } else if (latest.code === 'rendezvous-disabled-failure-streak') {
      if (lastRendezvousNoticeRef.current === latest.id) {
        return;
      }
      lastRendezvousNoticeRef.current = latest.id;
      setRendezvousDisabledReason('failure');
      if (isRendezvousMeshEnabled) {
        setIsRendezvousMeshEnabled(false);
      }
      persistRendezvousFlag(false);
      console.warn('[useP2P] Rendezvous mesh temporarily offline; using bootstrap peers only');
    } else if (latest.code === 'rendezvous-capability-ed25519') {
      setRendezvousDisabledReason(null);
    }
  }, [diagnosticEvents, isRendezvousMeshEnabled, persistRendezvousFlag]);

  const subscribeToStats = useCallback((listener: (value: P2PStats) => void) => {
    statsListenersRef.current.add(listener);
    return () => {
      statsListenersRef.current.delete(listener);
    };
  }, []);

  const clearDiagnostics = useCallback(() => {
    diagnosticsStore.clear();
    setDiagnosticEvents([]);
  }, [diagnosticsStore]);

  const enable = useCallback(async () => {
    // Connecting ends a pause, whichever button asked for it.
    if (controls.paused) applyControlState({ ...controls, paused: false }, { flag: 'paused' });
    await enableP2P();
  }, [applyControlState, controls, enableP2P]);

  const setControlFlag = useCallback(
    (key: keyof P2PControlState, value: boolean, options?: { autoResumeMs?: number }) => {
      if (controls[key] === value) {
        if (value && options?.autoResumeMs) {
          if (key === 'paused' && loadConnectionState().turnedOffAt) updateConnectionState({ resumeAt: Date.now() + options.autoResumeMs });
          applyControlState(controls, { flag: key, autoResumeMs: options.autoResumeMs });
        }
        if (key === 'autoConnect' && value) {
          const storedPreference = getStoredP2PPreference();
          if (storedPreference && !controls.manualAccept && !controls.isolate && !controls.paused && !isEnabled) {
            void enable();
          }
        }
        return;
      }

      const next: P2PControlState = {
        ...controls,
        [key]: value,
      };

      if (key === 'paused' && value) {
        if (isEnabled) {
          wasEnabledBeforePauseRef.current = true;
          disable({ persistPreference: false });
        } else {
          wasEnabledBeforePauseRef.current = false;
        }
        if (loadConnectionState().enabled) {
          const resumeAt = options?.autoResumeMs ? Date.now() + options.autoResumeMs : null;
          updateConnectionState({ turnedOffAt: Date.now(), resumeAt });
        }
        applyControlState(next, { flag: key, autoResumeMs: options?.autoResumeMs });
        return;
      }

      applyControlState(next, { flag: key, autoResumeMs: options?.autoResumeMs });

      if (key === 'paused' && !value) {
        const storedPreference = getStoredP2PPreference();
        const shouldResume = wasEnabledBeforePauseRef.current || (
          storedPreference &&
          next.autoConnect &&
          !next.manualAccept &&
          !next.isolate &&
          !next.paused
        );
        wasEnabledBeforePauseRef.current = false;
        if (storedPreference) updateConnectionState({ turnedOffAt: null, resumeAt: null });
        if (shouldResume && !isEnabled) {
          void enableP2P();
        }
        return;
      }

      if (key === 'autoConnect' && value) {
        const storedPreference = getStoredP2PPreference();
        if (storedPreference && !next.manualAccept && !next.isolate && !next.paused && !isEnabled) {
          void enable();
        }
        return;
      }

      if ((key === 'manualAccept' || key === 'isolate') && !value) {
        const storedPreference = getStoredP2PPreference();
        if (storedPreference && next.autoConnect && !next.manualAccept && !next.isolate && !next.paused && !isEnabled) {
          void enable();
        }
      }
    },
    [applyControlState, controls, disable, enable, enableP2P, isEnabled],
  );

  // A pause with a time limit ends then, also after a reload.
  useEffect(() => {
    const { turnedOffAt, resumeAt } = connectionState;
    if (!turnedOffAt || !resumeAt || !readyUser?.id) return;
    setControlResumes((targets) => ({ ...targets, paused: resumeAt }));
    const timer = setTimeout(() => {
      setControlResumes(({ paused: _ended, ...others }) => others);
      setControlFlag('paused', false);
    }, Math.max(0, resumeAt - Date.now()));
    return () => clearTimeout(timer);
  }, [connectionState, readyUser?.id, setControlFlag]);

  // Signing in or entering a cell turned the network on: it is not paused any more.
  useEffect(() => {
    if (controls.paused && connectionState.enabled && !connectionState.turnedOffAt) applyControlState({ ...controls, paused: false }, { flag: 'paused' });
  }, [applyControlState, connectionState, controls]);

  const requestChunk = useCallback(async (chunkHash: string): Promise<Uint8Array | null> => {
    if (!p2pManager) {
      console.warn('[useP2P] Cannot request chunk: P2P not enabled');
      return null;
    }

    return await p2pManager.requestChunk(chunkHash);
  }, []);

  const announceContent = useCallback((manifestHash: string) => {
    if (!p2pManager) {
      console.warn('[useP2P] Cannot announce content: P2P not enabled');
      return;
    }

    p2pManager.announceContent(manifestHash);
  }, []);

  const ensureManifest = useCallback(
    async (
      manifestId: string,
      options: EnsureManifestOptions = {}
    ): Promise<Manifest | null> => {
      // Route through standalone modes which bypass legacy P2PManager
      const connState = loadConnectionState();
      if (connState.mode === 'swarm') {
        try {
          const sm = getSwarmMeshStandalone();
          if (sm.getPhase() === 'online') {
            // Media someone is opening goes next in the one-at-a-time line.
            await sm.ensureManifestAndChunks(manifestId, undefined, { next: true });
            const { get: dbGet } = await import('@/lib/store');
            return await dbGet('manifests', manifestId) ?? null;
          }
        } catch (e) {
          console.warn('[useP2P] ensureManifest swarm fallback error:', e);
        }
      }
      if (connState.mode === 'builder') {
        try {
          const bm = getStandaloneBuilderMode();
          if (bm && typeof (bm as any).ensureManifestAndChunks === 'function') {
            await (bm as any).ensureManifestAndChunks(manifestId);
            const { get: dbGet } = await import('@/lib/store');
            return await dbGet('manifests', manifestId) ?? null;
          }
        } catch (e) {
          console.warn('[useP2P] ensureManifest builder fallback error:', e);
        }
      }

      if (!p2pManager) {
        console.warn('[useP2P] Cannot ensure manifest: P2P not enabled');
        return null;
      }

      return await p2pManager.ensureManifest(manifestId, options);
    },
    []
  );

  const broadcastPost = useCallback((post: Post) => {
    let sentToAny = false;
    // Sync boundary: inside a private cell, content stays in the cell and is
    // left unsynced so it is not mistaken for something the main mesh has.
    const meshAllowed = cellAllowsMeshBroadcast();

    // Primary path: SWARM Mesh standalone (the active production network)
    try {
      const sm = getSwarmMeshStandalone();
      if (meshAllowed && sm.getPhase() === 'online') {
        sm.broadcastNewPost(post as unknown as Record<string, unknown>);
        sentToAny = true;
      }
    } catch { /* ignore */ }

    // Also try Builder Mode standalone
    try {
      const bm = getStandaloneBuilderMode();
      if (bm.getPhase() === 'online') {
        bm.broadcastNewPost(post as unknown as Record<string, unknown>);
        sentToAny = true;
      }
    } catch { /* ignore */ }

    // Legacy adapter/manager fallback
    if (p2pManager && meshAllowed) {
      void p2pManager.broadcastPost(post);
      sentToAny = true;
    }

    // Mark as synced once broadcast to at least one peer (never from a private cell)
    if (sentToAny && meshAllowed && post.id && !post._syncedToMesh) {
      import("@/lib/store").then(({ get: getRecord, put: putRecord }) => {
        getRecord<Post>("posts", post.id).then(fresh => {
          if (fresh && !fresh._syncedToMesh) {
            putRecord("posts", { ...fresh, _syncedToMesh: true }).then(() => {
              window.dispatchEvent(new CustomEvent("p2p-posts-updated"));
            });
          }
        });
      }).catch(() => { /* non-critical */ });
    }
  }, []);

  const broadcastComment = useCallback((comment: Comment) => {
    const meshAllowed = cellAllowsMeshBroadcast();
    // Broadcast through SWARM Mesh standalone (not from inside a private cell)
    try {
      const sm = getSwarmMeshStandalone();
      if (meshAllowed && sm.getPhase() === 'online') {
        sm.broadcastComment(comment as unknown as Record<string, unknown>);
      }
    } catch { /* ignore */ }

    // Also try Builder Mode standalone
    try {
      const bm = getStandaloneBuilderMode();
      if (bm.getPhase() === 'online') {
        // Builder mode doesn't have broadcastComment — use channel broadcast
        bm.broadcast('comments', { type: 'comment_created', comment });
      }
    } catch { /* ignore */ }

    // Legacy manager
    if (p2pManager && meshAllowed) {
      p2pManager.broadcastComment(comment);
    }
  }, []);

  const isContentAvailable = useCallback((manifestHash: string): boolean => {
    if (!p2pManager) return false;
    return p2pManager.isContentAvailable(manifestHash);
  }, []);

  const getDiscoveredPeers = useCallback((): DiscoveredPeer[] => {
    if (p2pManager) {
      return p2pManager.getDiscoveredPeers();
    }

    const connState = loadConnectionState();
    const standalone = connState.mode === 'builder'
      ? getStandaloneBuilderMode()
      : connState.mode === 'swarm'
        ? getSwarmMeshStandalone()
        : null;

    if (!standalone) {
      return [];
    }

    const connected = new Set(standalone.getConnectedPeerIds());
    const library = standalone.getLibrary();
    const livePeerDetails = typeof standalone.getPeerDetails === 'function'
      ? standalone.getPeerDetails()
      : [];
    const livePeerMap = new Map(livePeerDetails.map((peer) => [peer.peerId, peer]));
    const libraryMap = new Map(library.map((peer) => [peer.peerId, peer]));
    const mergedPeerIds = new Set<string>([
      ...library.map((peer) => peer.peerId),
      ...livePeerDetails.map((peer) => peer.peerId),
    ]);

    return Array.from(mergedPeerIds).map((peerId) => {
      const libraryPeer = libraryMap.get(peerId);
      const livePeer = livePeerMap.get(peerId);
      const discoveredAt = libraryPeer?.addedAt || livePeer?.connectedAt || Date.now();
      const lastSeenAt = libraryPeer?.lastSeenAt || livePeer?.connectedAt || discoveredAt;
      const userId = libraryPeer?.nodeId || peerId;
      const sharedItems = typeof (livePeer as any)?.contentShared === 'number' ? (livePeer as any).contentShared : 0;

      // Use real profile data from profile-exchange, fallback to peerId
      const hasRealProfile = Boolean(libraryPeer?.username || libraryPeer?.displayName);
      const displayName = hasRealProfile
        ? (libraryPeer?.displayName || libraryPeer?.username)
        : undefined;
      const username = hasRealProfile ? libraryPeer?.username : undefined;
      const avatarRef = libraryPeer?.avatarRef || undefined;

      // For the label shown in UI, prefer real profile, then peerId (not fake alias)
      const fallbackLabel = peerId;

      return {
        peerId,
        userId,
        availableContent: new Set(Array.from({ length: sharedItems }, (_, index) => `${peerId}-content-${index}`)),
        discoveredAt: new Date(discoveredAt),
        lastSeen: new Date(lastSeenAt),
        profile: hasRealProfile
          ? { displayName, username, avatarRef }
          : { displayName: fallbackLabel },
        healthStatus: (connected.has(peerId) ? 'healthy' : 'unknown') as 'healthy' | 'degraded' | 'stale' | 'unknown',
      };
    }).sort((a, b) => b.lastSeen.getTime() - a.lastSeen.getTime());
  }, [p2pManager, libraryRevision]);

  const connectToPeer = useCallback((peerId: string, options: ConnectOptions = {}) => {
    const trimmed = peerId.trim();
    if (trimmed.length === 0) {
      return false;
    }
    if (outboundBlockedPeers.includes(trimmed)) {
      recordP2PDiagnostic({
        level: 'info',
        source: 'useP2P',
        code: 'connect-outbound-blocked',
        message: 'Connection blocked by outbound blocklist',
        context: { peerId: trimmed, source: options.source ?? 'auto' },
      });
      console.warn('[useP2P] Cannot connect to peer: outbound blocklist entry found', trimmed);
      import('sonner').then(({ toast }) => {
        toast.error('Cannot connect — peer is blocked', { id: `block-${trimmed}`, duration: 3000 });
      });
      return false;
    }

    // Builder or Swarm mode — delegate to standalone
    if (!p2pManager) {
      const connState = loadConnectionState();
      if (connState.mode === 'builder') {
        try {
          return getStandaloneBuilderMode().connectToPeer(trimmed);
        } catch {
          return false;
        }
      }
      if (connState.mode === 'swarm') {
        try {
          const intent = !options.manual ? 'auto' : options.source && LINK_DIALS.has(options.source) ? 'link' : 'person';
          return getSwarmMeshStandalone().connectToPeer(trimmed, intent);
        } catch {
          return false;
        }
      }
      console.warn('[useP2P] Cannot connect to peer: P2P not enabled');
      return false;
    }
    const result = p2pManager.connectToPeer(trimmed, options);
    return result;
  }, [outboundBlockedPeers]);

  const disconnectFromPeer = useCallback((peerId: string) => {
    // A Connect still knocking would undo it, also one made with their Node ID.
    for (const target of [...getManualConnects().keys()]) if (matchesManualTarget(target, peerId.trim())) cancelManualConnect(target);
    if (!p2pManager) {
      const connState = loadConnectionState();
      if (connState.mode === 'builder') {
        try { getStandaloneBuilderMode().disconnectPeer(peerId.trim()); } catch { /* no-op */ }
        return;
      }
      if (connState.mode === 'swarm') {
        try { getSwarmMeshStandalone().disconnectPeer(peerId.trim()); } catch { /* no-op */ }
        return;
      }
      console.warn('[useP2P] Cannot disconnect peer: P2P not enabled');
      return;
    }
    p2pManager.disconnectFromPeer(peerId);
  }, []);

  const getPeerId = useCallback((): string | null => {
    if (!p2pManager) {
      const connState = loadConnectionState();
      if (connState.mode === 'builder') {
        return getStandaloneBuilderMode().getPeerId();
      }
      if (connState.mode === 'swarm') {
        return getSwarmMeshStandalone().getPeerId();
      }
      return null;
    }
    return p2pManager.getPeerId();
  }, []);

  const getNodeId = useCallback((): string => {
    const connState = loadConnectionState();
    if (connState.mode === 'builder') {
      return getStandaloneBuilderMode().getNodeId();
    }
    if (connState.mode === 'swarm') {
      return getSwarmMeshStandalone().getNodeId();
    }
    return getLocalNodeId();
  }, []);

  const joinRoom = useCallback((roomName: string) => {
    if (!p2pManager) {
      console.warn('[useP2P] Cannot join room: P2P not enabled');
      return;
    }
    p2pManager.joinRoom(roomName);
  }, []);

  const leaveRoom = useCallback(() => {
    if (!p2pManager) {
      console.warn('[useP2P] Cannot leave room: P2P not enabled');
      return;
    }
    p2pManager.leaveRoom();
  }, []);

  const getCurrentRoom = useCallback((): string | null => {
    if (!p2pManager) return null;
    return p2pManager.getCurrentRoom();
  }, []);

  const blockPeer = useCallback(
    (peerId: string, direction: BlocklistDirection = 'all', reason?: string | null) => {
      syncBlocklist((previous) => upsertBlocklistEntry(previous, peerId, direction, reason ?? null));
    },
    [syncBlocklist],
  );

  const unblockPeer = useCallback(
    (peerId: string, direction?: BlocklistDirection) => {
      syncBlocklist((previous) => removeBlocklistEntry(previous, peerId, direction));
    },
    [syncBlocklist],
  );

  const isPeerBlocked = useCallback((peerId: string) => blockedPeerSet.has(peerId.trim()), [blockedPeerSet]);

  const approvePendingPeer = useCallback((peerId: string) => {
    if (!p2pManager) {
      console.warn('[useP2P] Cannot approve peer: P2P not enabled');
      return false;
    }
    return p2pManager.approvePendingPeer(peerId);
  }, []);

  const rejectPendingPeer = useCallback((peerId: string) => {
    if (!p2pManager) {
      console.warn('[useP2P] Cannot reject peer: P2P not enabled');
      return;
    }
    p2pManager.rejectPendingPeer(peerId);
  }, []);

  const getConnectionHealthSummary = useCallback(() => {
    if (p2pManager) {
      return p2pManager.getConnectionHealthSummary();
    }

    const connState = loadConnectionState();
    if (connState.mode === 'builder') {
      const peers = getStandaloneBuilderMode().getPeerDetails();
      const total = peers.length;
      const rttValues = peers.map(p => p.avgRttMs).filter((v): v is number => v != null);
      const avgRtt = rttValues.length > 0 ? rttValues.reduce((a, b) => a + b, 0) / rttValues.length : 0;
      const now = Date.now();
      const healthy = peers.filter(p => now - p.lastActivity < 20_000).length;
      const degraded = peers.filter(p => now - p.lastActivity >= 20_000 && now - p.lastActivity < 30_000).length;
      const stale = total - healthy - degraded;
      const avgSpeed = avgRtt > 0 ? Math.max(1, Math.min(100, Math.round(100 - Math.min(avgRtt, 990) / 10))) : 0;
      return { total, online: healthy, offline: total - healthy, avgSpeed, avgTrust: total > 0 ? healthy / total : 0, healthy, degraded, stale, avgRttMs: Math.round(avgRtt), avgPacketLoss: 0, handshakeConfidence: total > 0 ? healthy / total : 0 };
    }

    if (connState.mode === 'swarm') {
      const peers = getSwarmMeshStandalone().getPeerDetails();
      const total = peers.length;
      const rttValues = peers.map(p => p.avgRttMs).filter((v): v is number => v != null);
      const avgRtt = rttValues.length > 0 ? rttValues.reduce((a, b) => a + b, 0) / rttValues.length : 0;
      const now = Date.now();
      const healthy = peers.filter(p => now - p.lastActivity < 20_000).length;
      const degraded = peers.filter(p => now - p.lastActivity >= 20_000 && now - p.lastActivity < 30_000).length;
      const stale = total - healthy - degraded;
      const avgSpeed = avgRtt > 0 ? Math.max(1, Math.min(100, Math.round(100 - Math.min(avgRtt, 990) / 10))) : 0;
      return { total, online: healthy, offline: total - healthy, avgSpeed, avgTrust: total > 0 ? healthy / total : 0, healthy, degraded, stale, avgRttMs: Math.round(avgRtt), avgPacketLoss: 0, handshakeConfidence: total > 0 ? healthy / total : 0 };
    }

    return EMPTY_HEALTH_SUMMARY;
  }, []);

  const getActivePeerConnections = useCallback(() => {
    if (p2pManager) {
      return p2pManager.getActivePeerConnections();
    }

    const connState = loadConnectionState();
    if (connState.mode === 'builder') {
      return peerWalletConnections(getStandaloneBuilderMode().getPeerDetails(), getStandaloneBuilderMode().getLibrary());
    }
    if (connState.mode === 'swarm') {
      return peerWalletConnections(getSwarmMeshStandalone().getPeerDetails(), getSwarmMeshStandalone().getLibrary());
    }

    return [];
  }, []);

  const refreshPeerRegistry = useCallback(() => {
    if (!p2pManager) {
      console.warn('[useP2P] Cannot refresh peers: P2P not enabled');
      return;
    }
    p2pManager.refreshPeerRegistry();
  }, []);

  const openNodeDashboard = useCallback(() => {
    if (typeof window === 'undefined') {
      return;
    }
    window.dispatchEvent(new CustomEvent(NODE_DASHBOARD_OPEN_EVENT));
  }, []);

  const validateManifestSignature = useCallback(async (manifest: Manifest) => {
    return await verifyManifestSignature(manifest);
  }, []);

  const validatePostSignature = useCallback(async (post: Post) => {
    return await verifyPostSignature(post);
  }, []);

  return {
    isEnabled,
    isConnecting,
    stats,
    activeSignalingEndpoint,
    isRendezvousMeshEnabled,
    rendezvousDisabledReason,
    rendezvousConfig,
    controls,
    controlResumes,
    blockedPeers,
    blocklist,
    pendingPeers,
    enable,
    disable,
    enableRendezvousMesh,
    disableRendezvousMesh,
    setRendezvousMeshEnabled,
    setControlFlag,
    requestChunk,
    announceContent,
    ensureManifest,
    isContentAvailable,
    getDiscoveredPeers,
    broadcastPost,
    broadcastComment,
    connectToPeer,
    disconnectFromPeer,
    getPeerId,
    getNodeId,
    joinRoom,
    leaveRoom,
    getCurrentRoom,
    subscribeToStats,
    blockPeer,
    unblockPeer,
    isPeerBlocked,
    approvePendingPeer,
    rejectPendingPeer,
    getConnectionHealthSummary,
    getActivePeerConnections,
    refreshPeerRegistry,
    openNodeDashboard,
    diagnostics: diagnosticEvents,
    clearDiagnostics,
    validateManifestSignature,
    validatePostSignature,
  };
}
