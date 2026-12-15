import type {
  TransportMessageHandler,
  TransportPeerListener,
  TransportRuntimeStatus,
  TransportStateValue,
  TransportStatusListener,
} from './types';
import type { GunRoot } from './gunRoot';
import { acquireGunRoot, type GunLease, type GunTrafficClass } from './gunPool';

interface BroadcastEnvelope {
  type: string;
  payload: unknown;
  from: string;
  target?: string | null;
  transport: 'gun';
  id: string;
}

export interface GunAdapterOptions {
  peers?: string[];
  channelName?: string;
  graphKey?: string;
  registryMode?: boolean;
  /**
   * Per-peer inbox: listen only on `<graphKey>/<localPeerId>` and write
   * targeted sends to `<graphKey>/<targetPeerId>`, so each node receives only
   * its own messages instead of the whole graph.
   */
  inbox?: boolean;
  /** Ignore graph entries older than this (Gun replays stored history on subscribe). */
  maxAgeMs?: number;
  /**
   * Share the underlying Gun root (and its relay sockets) with other adapters
   * of the same class and relay list in this tab (see gunPool.ts). Omitted:
   * this adapter gets a root of its own.
   */
  trafficClass?: GunTrafficClass;
}

const DEFAULT_CHANNEL = 'swarm-space-gun';
const DEFAULT_GRAPH_KEY = 'swarm-space/chunks';
/** Pause before the second import attempt. */
const IMPORT_RETRY_MS = 2_000;
/**
 * After stop(), this adapter's graph subscriptions and its hold on the relay
 * sockets end this long later, so writes made just before it (a room leave,
 * a last knock) still complete. Messages arriving meanwhile are ignored.
 */
export const GUN_RELEASE_FLUSH_MS = 1_000;

/** Resources one start acquired; released exactly once, by whoever owns them at that moment. */
interface StartResources {
  lease: GunLease | null;
  gun: GunRoot | null;
  offs: Array<() => void>;
}

export class GunAdapter {
  private gun: GunRoot | null = null;
  private broadcast: BroadcastChannel | null = null;
  private readonly messageHandlers = new Map<string, Set<TransportMessageHandler>>();
  private readonly peerListeners = new Set<TransportPeerListener>();
  private readonly statusListeners = new Set<TransportStatusListener>();
  private readonly peerIds = new Set<string>();
  private readonly seenMessageIds = new Set<string>();
  private status: TransportRuntimeStatus = { state: 'idle', lastError: null };
  private localPeerId: string | null = null;
  /** Bumped by every start and stop: work captured under an older value is stale. */
  private generation = 0;
  /** The start in flight (single-flight per peer id). */
  private starting: { peerId: string; promise: Promise<void> } | null = null;
  /** Resources of the current, completed start. */
  private current: StartResources | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private retryWake: (() => void) | null = null;
  private lastBroadcastLog: Record<string, number> = {};

  constructor(private readonly options: GunAdapterOptions = {}) {}

  /**
   * Start for `peerId`. Concurrent calls for the same id share one start; a
   * call for another id stops the current one first. A start that `stop()`
   * (or a newer start) overtakes releases only what it acquired itself and
   * never touches status, the BroadcastChannel or anyone's queue.
   */
  start(context: { peerId: string }): Promise<void> {
    const peerId = context.peerId;
    if (this.starting && this.starting.peerId === peerId) return this.starting.promise;
    if (this.localPeerId === peerId && this.current && (this.status.state === 'ready' || this.status.state === 'active')) {
      return Promise.resolve();
    }
    if (this.localPeerId !== null || this.starting) this.stop();

    const generation = ++this.generation;
    this.localPeerId = peerId;
    this.updateStatus('initializing');
    const promise = this.runStart(generation, peerId).finally(() => {
      if (this.starting?.promise === promise) this.starting = null;
    });
    this.starting = { peerId, promise };
    return promise;
  }

  /** Release everything this adapter holds. Idempotent; also cancels a start in flight. */
  stop(): void {
    const wasActive = this.localPeerId !== null || this.starting !== null || this.current !== null;
    this.generation++;
    this.starting = null;
    this.cancelRetryTimer();
    const resources = this.current;
    this.current = null;
    this.gun = null;
    if (resources) this.releaseResources(resources, GUN_RELEASE_FLUSH_MS);
    if (this.broadcast) {
      try { this.broadcast.close(); } catch { /* ignore */ }
      this.broadcast = null;
    }
    this.peerIds.clear();
    this.seenMessageIds.clear();
    this.localPeerId = null;
    if (wasActive) this.updateStatus('idle');
  }

  /** True when a send would be handed to Gun or the BroadcastChannel right now (not proof a relay is reachable). */
  canSubmit(): boolean {
    return this.localPeerId !== null && this.starting === null && (this.gun !== null || this.broadcast !== null);
  }

  getStatus(): TransportRuntimeStatus {
    return this.status;
  }

  send(channel: string, peerId: string, payload: unknown): boolean {
    if (!this.localPeerId || this.starting) return false;
    let delivered = false;
    const id = this.createMessageId();

    if (this.gun) {
      try {
        const baseKey = this.options.graphKey ?? DEFAULT_GRAPH_KEY;
        const graphKey = this.options.inbox ? `${baseKey}/${peerId}` : baseKey;
        const envelope = {
          id,
          type: channel,
          payload,
          from: this.localPeerId,
          target: peerId,
          transport: 'gun' as const,
          timestamp: Date.now(),
        };
        console.log(`[GunAdapter] 📤 Sending to ${peerId} on channel ${channel}`);
        this.gun.get(graphKey).set(envelope as never);
        delivered = true;
      } catch (error) {
        console.warn('[GunAdapter] Failed to publish message to GUN graph', error);
      }
    }

    if (!delivered && this.broadcast) {
      const envelope: BroadcastEnvelope = {
        id,
        type: channel,
        payload,
        from: this.localPeerId,
        target: peerId,
        transport: 'gun',
      };
      try {
        this.broadcast.postMessage(envelope);
        delivered = true;
      } catch (error) {
        console.warn('[GunAdapter] Failed to broadcast fallback message', error);
      }
    }

    if (delivered) {
      this.updateStatus('active');
    }

    return delivered;
  }

  /**
   * Broadcast a message to ALL peers (no specific target).
   *
   * In registry mode each peer normally owns one graph slot (its peerId), so
   * the latest write wins. Pass `slot` for messages that must not be
   * overwritten by the next presence beacon before a relay syncs them
   * (e.g. invite knocks sent while the relay connection is still opening).
   */
  broadcastToAll(channel: string, payload: unknown, options: { slot?: string } = {}): boolean {
    if (!this.localPeerId || this.starting) return false;
    let delivered = false;
    const id = this.createMessageId();

    if (this.gun) {
      try {
        const graphKey = this.options.graphKey ?? DEFAULT_GRAPH_KEY;
        const envelope = {
          id,
          type: channel,
          payload,
          from: this.localPeerId,
          target: null, // No specific target = broadcast to all
          transport: 'gun' as const,
          timestamp: Date.now(),
        };
        // Throttled log: broadcastToAll fires on every presence tick. Log at
        // most once per channel every 10 s.
        const now = Date.now();
        if (!this.lastBroadcastLog[channel] || now - this.lastBroadcastLog[channel] > 10000) {
          this.lastBroadcastLog[channel] = now;
          console.log(`[GunAdapter] 📡 Broadcasting on channel ${channel}`);
        }
        const graph = this.gun.get(graphKey);
        if (this.options.registryMode) {
          // A plain put on the slot reaches live map().on() subscribers and
          // late joiners (checked in real browsers, PR #551). Writing a
          // separate soul and linking it in lost first writes and stopped
          // brand-new and guest users from auto-connecting.
          graph.get(options.slot ?? this.localPeerId).put(envelope as never);
        } else {
          graph.set(envelope as never);
        }
        delivered = true;
      } catch (error) {
        console.warn('[GunAdapter] Failed to broadcast message to GUN graph', error);
      }
    }

    if (!delivered && this.broadcast) {
      const envelope: BroadcastEnvelope = {
        id,
        type: channel,
        payload,
        from: this.localPeerId,
        target: null,
        transport: 'gun',
      };
      try {
        this.broadcast.postMessage(envelope);
        delivered = true;
      } catch (error) {
        console.warn('[GunAdapter] Failed to broadcast fallback message', error);
      }
    }

    if (delivered) {
      this.updateStatus('active');
    }

    return delivered;
  }

  onMessage(channel: string, handler: TransportMessageHandler): () => void {
    if (!this.messageHandlers.has(channel)) {
      this.messageHandlers.set(channel, new Set());
    }
    const handlers = this.messageHandlers.get(channel)!;
    handlers.add(handler);
    return () => {
      handlers.delete(handler);
      if (handlers.size === 0 && this.messageHandlers.get(channel) === handlers) {
        this.messageHandlers.delete(channel);
      }
    };
  }

  onPeerUpdate(listener: TransportPeerListener): () => void {
    this.peerListeners.add(listener);
    listener(Array.from(this.peerIds));
    return () => {
      this.peerListeners.delete(listener);
    };
  }

  onStatusChange(listener: TransportStatusListener): () => void {
    this.statusListeners.add(listener);
    listener(this.status);
    return () => {
      this.statusListeners.delete(listener);
    };
  }

  private isCurrent(generation: number): boolean {
    return generation === this.generation;
  }

  private async runStart(generation: number, peerId: string): Promise<void> {
    const resources: StartResources = { lease: null, gun: null, offs: [] };
    let joined = false;
    let lastError: string | null = null;
    try {
      joined = await this.acquireGun(generation, peerId, resources);
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
    if (!this.isCurrent(generation)) {
      // Overtaken by stop() or a newer start: release only our own resources.
      this.releaseResources(resources);
      return;
    }
    this.current = resources;
    this.gun = resources.gun;
    this.ensureBroadcastChannel();
    if (joined) {
      this.updateStatus('ready');
    } else {
      this.updateStatus('degraded', lastError ?? 'GUN.js unavailable - using broadcast fallback');
    }
  }

  /** Lease the Gun root (one retry) and subscribe. Resources land in `resources` as they are made. */
  private async acquireGun(generation: number, peerId: string, resources: StartResources): Promise<boolean> {
    for (let attempt = 0; attempt < 2; attempt++) {
      if (!this.isCurrent(generation)) return false;
      try {
        // Gun must own its native WebSocket: wrapping it breaks Gun's wire
        // loop and retry counter, which silences presence and invite knocks.
        const lease = await acquireGunRoot(this.options.peers ?? [], this.options.trafficClass ?? null);
        resources.lease = lease;
        resources.gun = lease.root;
        if (!this.isCurrent(generation)) return false;
        this.subscribe(generation, peerId, resources);
        console.log(`[GunAdapter] ✅ GUN initialized successfully (attempt ${attempt + 1})`);
        return true;
      } catch (error) {
        console.warn(`[GunAdapter] Attempt ${attempt + 1} failed to initialize GUN`, error);
        // A partial start (root leased, subscription failed) is released here.
        this.releaseResources(resources);
        if (attempt === 0 && await this.waitForRetry(generation)) continue;
        throw error;
      }
    }
    return false;
  }

  private subscribe(generation: number, peerId: string, resources: StartResources): void {
    const baseKey = this.options.graphKey ?? DEFAULT_GRAPH_KEY;
    const graphKey = this.options.inbox ? `${baseKey}/${peerId}` : baseKey;
    console.log(`[GunAdapter] 👂 Listening on GUN graph: ${graphKey}`);
    // Our own reference-counted subscription: releasing it never detaches
    // another consumer listening on the same key of a shared root.
    resources.offs.push(resources.lease!.subscribe(graphKey, (data) => {
      // Stale callbacks (a released start, or one overtaken mid-start) are dropped.
      if (this.current !== resources && !(this.isCurrent(generation) && this.current === null)) return;
      this.handleGraphMessage(data as BroadcastEnvelope & { timestamp?: number });
    }));
  }

  private handleGraphMessage(data: BroadcastEnvelope & { timestamp?: number }): void {
    if (!data || typeof data !== 'object') return;
    if (!data.id || this.seenMessageIds.has(data.id)) return;
    this.seenMessageIds.add(data.id);
    if (!data.from || data.from === this.localPeerId) return;
    const maxAgeMs = this.options.maxAgeMs;
    if (maxAgeMs !== undefined && (typeof data.timestamp !== 'number' || Date.now() - data.timestamp > maxAgeMs)) {
      return;
    }
    // Accept broadcast messages (target=null) or messages targeting us
    if (data.target && this.localPeerId && data.target !== this.localPeerId) return;

    console.log(`[GunAdapter] 📨 Received message from ${data.from} on channel ${data.type}`, data.target ? `(targeted)` : '(broadcast)');

    this.peerIds.add(data.from);
    this.emitPeerUpdate();
    this.emitMessage(data.type, data.from, data.payload);
    this.updateStatus('active');
  }

  /** Wait before the import retry; false when stop() or a newer start cancelled it. */
  private waitForRetry(generation: number): Promise<boolean> {
    return new Promise((resolve) => {
      this.cancelRetryTimer();
      this.retryWake = () => resolve(false);
      this.retryTimer = setTimeout(() => {
        this.retryTimer = null;
        this.retryWake = null;
        resolve(this.isCurrent(generation));
      }, IMPORT_RETRY_MS);
    });
  }

  private cancelRetryTimer(): void {
    if (this.retryTimer !== null) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    const wake = this.retryWake;
    this.retryWake = null;
    wake?.();
  }

  /**
   * Release a start's subscriptions and lease. With `flushMs`, the release
   * waits that long: detaching a graph key at once cancels a write still in
   * flight on it (seen with a room leave), and Gun callbacks in the meantime
   * are already ignored because `resources` is no longer current.
   */
  private releaseResources(resources: StartResources, flushMs = 0): void {
    const offs = resources.offs;
    resources.offs = [];
    const lease = resources.lease;
    resources.lease = null;
    resources.gun = null;
    const release = () => {
      for (const off of offs) {
        try { off(); } catch (error) { console.warn('[GunAdapter] Teardown listener failed', error); }
      }
      // The pool closes the sockets once no other consumer holds the root.
      try { lease?.release(); } catch (error) { console.warn('[GunAdapter] Failed to release GUN relays', error); }
    };
    if (flushMs > 0) setTimeout(release, flushMs);
    else release();
  }

  private ensureBroadcastChannel(): void {
    if (typeof window === 'undefined' || typeof window.BroadcastChannel === 'undefined') {
      return;
    }
    if (this.broadcast) {
      return;
    }
    const channelName = this.options.channelName ?? DEFAULT_CHANNEL;
    const broadcast = new BroadcastChannel(channelName);
    this.broadcast = broadcast;
    broadcast.addEventListener('message', ((event: MessageEvent<BroadcastEnvelope>) => {
      if (this.broadcast !== broadcast) return;
      const data = event.data;
      if (!data || data.transport !== 'gun') {
        return;
      }
      if (this.seenMessageIds.has(data.id)) {
        return;
      }
      this.seenMessageIds.add(data.id);
      if (data.target && this.localPeerId && data.target !== this.localPeerId) {
        return;
      }
      if (!data.from || data.from === this.localPeerId) {
        return;
      }
      this.peerIds.add(data.from);
      this.emitPeerUpdate();
      this.emitMessage(data.type, data.from, data.payload);
      this.updateStatus('active');
    }) as EventListener);
  }

  private emitMessage(channel: string, peerId: string, payload: unknown): void {
    // Emit to specific channel handlers
    const handlers = this.messageHandlers.get(channel);
    if (handlers) {
      for (const handler of handlers) {
        try {
          handler(peerId, payload);
        } catch (error) {
          console.warn('[GunAdapter] Message handler failed', error);
        }
      }
    }

    // Emit to wildcard handlers with channel info wrapped
    const wildcardHandlers = this.messageHandlers.get('*');
    if (wildcardHandlers) {
      for (const handler of wildcardHandlers) {
        try {
          handler(peerId, { channel, payload });
        } catch (error) {
          console.warn('[GunAdapter] Wildcard handler failed', error);
        }
      }
    }
  }

  private emitPeerUpdate(): void {
    const peers = Array.from(this.peerIds);
    for (const listener of this.peerListeners) {
      try {
        listener(peers);
      } catch (error) {
        console.warn('[GunAdapter] Peer listener failed', error);
      }
    }
  }

  private updateStatus(state: TransportStateValue, error?: string | null): void {
    this.status = {
      state,
      lastError: error ?? this.status.lastError,
    };
    for (const listener of this.statusListeners) {
      try {
        listener(this.status);
      } catch (listenerError) {
        console.warn('[GunAdapter] Status listener failed', listenerError);
      }
    }
  }

  private createMessageId(): string {
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  }
}
