/**
 * Gun relay link for peers whose direct dial stalled.
 *
 * Uses the same GunAdapter transport the HybridOrchestrator wraps as its Gun
 * layer, in per-peer inbox mode (`swarm-space/mesh-relay/<peerId>`), so each
 * node only receives what is addressed to it. Started lazily on the first
 * stall: a network where every dial opens never touches the relay.
 */

import { GUN_RELAYS } from './gunRelays';

export const MESH_RELAY_CHANNEL = 'mesh-relay';
export const MESH_RELAY_GRAPH_KEY = 'swarm-space/mesh-relay';
/** Relayed envelopes older than this are stale history, not live traffic. */
export const MESH_RELAY_MAX_AGE_MS = 60_000;
const MAX_QUEUED = 50;

export interface RelayTransport {
  start(context: { peerId: string }): Promise<void>;
  stop(): void;
  send(channel: string, peerId: string, payload: unknown): boolean;
  onMessage(channel: string, handler: (peerId: string, payload: unknown) => void): () => void;
}

export type RelayTransportFactory = () => Promise<RelayTransport>;

export const defaultRelayTransportFactory: RelayTransportFactory = async () => {
  const { GunAdapter } = await import('./transports/gunAdapter');
  return new GunAdapter({
    peers: GUN_RELAYS,
    graphKey: MESH_RELAY_GRAPH_KEY,
    inbox: true,
    maxAgeMs: MESH_RELAY_MAX_AGE_MS,
    // One inbox for every stalled route, on the Global Cell's relay sockets.
    trafficClass: 'coordination',
  });
};

export class MeshRelayLink {
  private transport: RelayTransport | null = null;
  private starting: { peerId: string; promise: Promise<void> } | null = null;
  private localPeerId: string | null = null;
  /** Bumped by every start and stop: a start captured under an older value is stale. */
  private generation = 0;
  private queue: Array<{ target: string; raw: string }> = [];
  private unsubscribe: (() => void) | null = null;
  private readonly handlers = new Set<(from: string, raw: string) => void>();

  constructor(private readonly factory: RelayTransportFactory = defaultRelayTransportFactory) {}

  isStarted(): boolean {
    return this.transport !== null;
  }

  /** True while started or starting (the inbox is held). */
  isActive(): boolean {
    return this.transport !== null || this.starting !== null;
  }

  /**
   * Starts the relay once; later calls for the same peer share the same start.
   * A different peer id, or a stop() while starting, makes the earlier start
   * stale: it then releases only its own transport and never flushes the queue.
   */
  ensureStarted(localPeerId: string): Promise<void> {
    if (this.transport && this.localPeerId === localPeerId) return Promise.resolve();
    if (this.starting && this.starting.peerId === localPeerId) return this.starting.promise;
    if (this.transport || this.starting) this.stop();
    const generation = ++this.generation;
    this.localPeerId = localPeerId;
    const promise = (async () => {
      let transport: RelayTransport | null = null;
      try {
        transport = await this.factory();
        if (generation !== this.generation) { transport.stop(); return; }
        await transport.start({ peerId: localPeerId });
        if (generation !== this.generation) { transport.stop(); return; }
        this.transport = transport;
        this.unsubscribe = transport.onMessage(MESH_RELAY_CHANNEL, (from, payload) => {
          if (this.transport !== transport || typeof payload !== 'string') return;
          for (const handler of this.handlers) {
            try { handler(from, payload); } catch { /* ignore */ }
          }
        });
        const queued = this.queue;
        this.queue = [];
        for (const { target, raw } of queued) transport.send(MESH_RELAY_CHANNEL, target, raw);
      } catch (err) {
        if (transport && this.transport !== transport) { try { transport.stop(); } catch { /* ignore */ } }
        if (generation === this.generation) this.queue = [];
        console.warn('[MeshRelay] Relay start failed:', err);
      }
    })().finally(() => {
      if (this.starting?.promise === promise) this.starting = null;
    });
    this.starting = { peerId: localPeerId, promise };
    return promise;
  }

  /** Sends one serialized mesh message to `target`; queues while starting. */
  send(target: string, raw: string): boolean {
    if (this.transport) return this.transport.send(MESH_RELAY_CHANNEL, target, raw);
    if (!this.starting) return false;
    if (this.queue.length >= MAX_QUEUED) this.queue.shift();
    this.queue.push({ target, raw });
    return true;
  }

  onMessage(handler: (from: string, raw: string) => void): () => void {
    this.handlers.add(handler);
    return () => { this.handlers.delete(handler); };
  }

  /** Release the inbox (idempotent). Message handlers stay registered for the next start. */
  stop(): void {
    this.generation++;
    this.starting = null;
    this.unsubscribe?.();
    this.unsubscribe = null;
    const transport = this.transport;
    this.transport = null;
    try { transport?.stop(); } catch { /* ignore */ }
    this.localPeerId = null;
    this.queue = [];
  }
}
