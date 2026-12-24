/**
 * Shares a personal server's MintMe pool bridge with directly connected peers,
 * so a peer without a server can mine through it.
 *
 * Only the public wss address travels, never credentials. An offer lasts as
 * long as the link to the peer that made it. Receiving one never starts mining:
 * the peer's own miner switch still decides, because mining uses their computer.
 */
import { sanitizeStratumProxyUrl } from "@/lib/blockchain/mintmeMiner/stratum";
import type { MinerStatus } from "@/lib/blockchain/mintmeMiner/miner";
import { getMintMeBridgeUrl, getMintMeMinerEnabled, getMintMeMinerServer, MINTME_BRIDGE_PATH } from "./mintmeMinerPreference";

export const MINTME_BRIDGE_CHANNEL = "mintme-bridge-share";
const MAX_URL_LENGTH = 300;

/** `ask`: is your bridge shared? `offer`: yes, here. `withdraw`: no longer. */
type Message = { kind: "ask" } | { kind: "offer"; url: string } | { kind: "withdraw" };

interface BridgeMesh {
  getConnectedPeers(): string[];
  send(channel: string, peerId: string, payload: unknown): Promise<boolean>;
  broadcast(channel: string, payload: unknown): void;
  onMessage(channel: string, handler: (peerId: string, payload: unknown) => void): () => void;
}

const offers = new Map<string, string>();
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((listener) => listener());

/** Bridge offered by a connected peer: the oldest live offer, so it stays put as others arrive. */
export function getSharedMintMeBridgeUrl(): string | null {
  return offers.values().next().value ?? null;
}

export function onSharedMintMeBridgeChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function offeredUrl(value: unknown): string | null {
  if (typeof value !== "string" || value.length > MAX_URL_LENGTH) return null;
  const url = sanitizeStratumProxyUrl(value);
  return url && new URL(url).pathname === MINTME_BRIDGE_PATH ? url : null;
}

/**
 * This device's bridge, when it may be shared: sharing is on for the server the
 * miner uses, and the miner is getting work through it, so it is known to work.
 */
export function shareableMintMeBridgeUrl(status: MinerStatus): string | null {
  const server = getMintMeMinerServer();
  if (status !== "mining" || !getMintMeMinerEnabled() || !server?.sharePublic || server.paused) return null;
  return getMintMeBridgeUrl();
}

export class MintMeBridgeSharing {
  private shared: string | null = null;
  private asked = new Set<string>();
  private unsubscribe: () => void;

  constructor(private readonly mesh: BridgeMesh) {
    this.unsubscribe = mesh.onMessage(MINTME_BRIDGE_CHANNEL, (peerId, payload) => this.receive(peerId, payload));
    this.peersChanged();
  }

  /** Tell connected peers when this device's bridge becomes available, moves or goes away. */
  share(url: string | null): void {
    if (url === this.shared) return;
    this.shared = url;
    this.mesh.broadcast(MINTME_BRIDGE_CHANNEL, this.answer());
  }

  /** Ask newly connected peers for a bridge and forget the offers of those who left. */
  peersChanged(): void {
    const connected = new Set(this.mesh.getConnectedPeers());
    for (const peerId of this.asked) if (!connected.has(peerId)) this.asked.delete(peerId);
    for (const peerId of connected) {
      if (this.asked.has(peerId)) continue;
      this.asked.add(peerId);
      void this.mesh.send(MINTME_BRIDGE_CHANNEL, peerId, { kind: "ask" } satisfies Message);
    }
    let changed = false;
    for (const peerId of [...offers.keys()]) if (!connected.has(peerId)) changed = offers.delete(peerId) || changed;
    if (changed) notify();
  }

  dispose(): void {
    this.share(null);
    this.unsubscribe();
    if (offers.size) { offers.clear(); notify(); }
  }

  private answer(): Message {
    return this.shared ? { kind: "offer", url: this.shared } : { kind: "withdraw" };
  }

  private receive(peerId: string, payload: unknown): void {
    const message = payload as { kind?: unknown; url?: unknown } | null;
    if (message?.kind === "ask") {
      if (this.shared) void this.mesh.send(MINTME_BRIDGE_CHANNEL, peerId, this.answer());
      return;
    }
    if (message?.kind !== "offer" && message?.kind !== "withdraw") return;
    const url = message.kind === "offer" && this.mesh.getConnectedPeers().includes(peerId) ? offeredUrl(message.url) : null;
    if (url === (offers.get(peerId) ?? null)) return;
    if (url) offers.set(peerId, url); else offers.delete(peerId);
    notify();
  }
}
