/**
 * ═══════════════════════════════════════════════════════════════════════
 * Mesh ↔ Torrent Adapter Bridge
 * ═══════════════════════════════════════════════════════════════════════
 *
 * Adapts the active mesh instance (StandaloneSwarmMesh or
 * StandaloneBuilderMode) to the MeshTransportAdapter interface
 * expected by TorrentSwarm.
 *
 * Usage:
 *   const adapter = createSwarmMeshAdapter(meshInstance, localPeerId);
 *   const torrent = getTorrentSwarm(adapter);
 *   torrent.start();
 * ═══════════════════════════════════════════════════════════════════════
 */

import type { MeshTransportAdapter } from "./torrentSwarm.standalone";
import { shouldYieldTorrents } from "./callActivity";
import { mayShare, onSharingChange, sharesFiles, waitToShare } from "./backgroundSharing";
import { registerPeerBacklogProbe } from "./peerBacklog";
import { isContentBurned } from "@/lib/blockchain/burnVaultStore";
import type { StandaloneSwarmMesh } from "./swarmMesh.standalone";
import type { StandaloneBuilderMode } from "./builderMode.standalone-archived";

type AnyMesh = StandaloneSwarmMesh | StandaloneBuilderMode;

export function createMeshTorrentAdapter(
  mesh: AnyMesh,
  localPeerId: string
): MeshTransportAdapter & { waitToShare(bytes: number): Promise<boolean> } {
  // One read-only total for ambient work that yields to the network: bytes
  // waiting to go out to every connected peer. No peer or message is exposed.
  registerPeerBacklogProbe(() => {
    const m = mesh as AnyMesh & { getBufferedAmount?: (id: string) => number };
    if (typeof m.getBufferedAmount !== "function") return 0;
    let total = 0;
    for (const id of mesh.getConnectedPeerIds()) total += m.getBufferedAmount(id);
    return total;
  });
  return {
    localPeerId,

    send(channel: string, peerId: string, payload: unknown): Promise<boolean> {
      return mesh.send(channel, peerId, payload);
    },

    broadcast(channel: string, payload: unknown): void {
      mesh.broadcast(channel, payload);
    },

    onMessage(channel: string, handler: (peerId: string, payload: unknown) => void): () => void {
      return mesh.onMessage(channel, handler);
    },

    getConnectedPeerIds(): string[] {
      return mesh.getConnectedPeerIds();
    },

    isCallActive(): boolean {
      return shouldYieldTorrents();
    },

    sharesFiles,
    mayShare,
    waitToShare,
    onSharingChange,

    // Burn Vault: a file retired on this device is never pulled again, even
    // when a peer announces it as a torrent.
    isContentRefused(manifestId: string): boolean {
      return isContentBurned(manifestId);
    },

    rankPeers(peerIds: string[]): string[] {
      const m = mesh as AnyMesh & { rankPeersBySynapticPath?: (ids: readonly string[]) => string[] };
      return typeof m.rankPeersBySynapticPath === "function" ? m.rankPeersBySynapticPath(peerIds) : peerIds;
    },

    noteSourceOutcome(peerId: string, elapsedMs: number, ok: boolean): void {
      const m = mesh as AnyMesh & { noteSourceOutcome?: (id: string, ms: number, ok: boolean) => void };
      m.noteSourceOutcome?.(peerId, elapsedMs, ok);
    },

    getBufferedAmount(peerId: string): number {
      const m = mesh as AnyMesh & { getBufferedAmount?: (id: string) => number };
      return typeof m.getBufferedAmount === "function" ? m.getBufferedAmount(peerId) : 0;
    },
  };
}
