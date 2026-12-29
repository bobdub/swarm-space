/**
 * Shares a personal server's MintMe pool bridge with directly connected peers,
 * so a peer without a server can mine through it.
 *
 * Only the public wss address and the server owner's public MintMe receiving
 * address travel, never credentials. A bridge on the member's own computer
 * (MINTME_LOCAL_BRIDGE, or any local address) is never offered and never taken. An offer lasts as
 * long as the link to the peer that made it. Receiving one never starts mining:
 * the peer's own miner switch still decides, because mining uses their computer.
 */
import { sanitizeStratumProxyUrl } from "@/lib/blockchain/mintmeMiner/stratum";
import { isPayoutAddress } from "@/lib/blockchain/mintmeMiner/miningSplit";
import type { MinerStatus } from "@/lib/blockchain/mintmeMiner/miner";
import { getMintMeBridgeUrl, getMintMeMinerEnabled, getMintMeMinerServer, MINTME_BRIDGE_PATH } from "./mintmeMinerPreference";

export const MINTME_BRIDGE_CHANNEL = "mintme-bridge-share";
const MAX_URL_LENGTH = 300;

/** A bridge and the receiving address of the member whose server it runs on. */
export interface SharedBridge { url: string; owner: string }

/** `ask`: is your bridge shared? `offer`: yes, here. `withdraw`: no longer. */
type Message = { kind: "ask" } | ({ kind: "offer" } & SharedBridge) | { kind: "withdraw" };

interface BridgeMesh {
  getConnectedPeers(): string[];
  send(channel: string, peerId: string, payload: unknown): Promise<boolean>;
  broadcast(channel: string, payload: unknown): void;
  onMessage(channel: string, handler: (peerId: string, payload: unknown) => void): () => void;
}

const offers = new Map<string, SharedBridge>();
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((listener) => listener());

/** Bridge offered by a connected peer: the oldest live offer, so it stays put as others arrive. */
export function getSharedMintMeBridge(): SharedBridge | null {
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
  // Checked again here, whatever the preference gives: only a public wss address ever leaves this device.
  return offeredUrl(getMintMeBridgeUrl());
}

export class MintMeBridgeSharing {
  private shared: SharedBridge | null = null;
  private asked = new Set<string>();
  private unsubscribe: () => void;

  constructor(private readonly mesh: BridgeMesh) {
    this.unsubscribe = mesh.onMessage(MINTME_BRIDGE_CHANNEL, (peerId, payload) => this.receive(peerId, payload));
    this.peersChanged();
  }

  /** Tell connected peers when this device's bridge becomes available, moves or goes away. */
  share(bridge: SharedBridge | null): void {
    // The last gate before the mesh: what is no public bridge is not said at all.
    if (bridge && offeredUrl(bridge.url) !== bridge.url) bridge = null;
    if (bridge?.url === this.shared?.url && bridge?.owner === this.shared?.owner) return;
    this.shared = bridge;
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
    return this.shared ? { kind: "offer", ...this.shared } : { kind: "withdraw" };
  }

  private receive(peerId: string, payload: unknown): void {
    const message = payload as { kind?: unknown; url?: unknown; owner?: unknown } | null;
    if (message?.kind === "ask") {
      if (this.shared) void this.mesh.send(MINTME_BRIDGE_CHANNEL, peerId, this.answer());
      return;
    }
    if (message?.kind !== "offer" && message?.kind !== "withdraw") return;
    const url = message.kind === "offer" && this.mesh.getConnectedPeers().includes(peerId) ? offeredUrl(message.url) : null;
    // Without the owner's address their share could not be mined for them, so there is no offer.
    const next = url && isPayoutAddress(message.owner) ? { url, owner: message.owner } : null;
    const known = offers.get(peerId);
    if (next?.url === known?.url && next?.owner === known?.owner) return;
    if (next) offers.set(peerId, next); else offers.delete(peerId);
    notify();
  }
}
