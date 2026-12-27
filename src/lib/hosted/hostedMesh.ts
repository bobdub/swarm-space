/** Hosted pages over the app's mesh, on direct links only. */
import { getSwarmMeshStandalone } from '@/lib/p2p/swarmMesh.standalone';
import { attachHostedHost } from './hostedHost';
import type { HostedMesh } from './hostedWire';

export function hostedMesh(): HostedMesh {
  const mesh = getSwarmMeshStandalone();
  return {
    send: async (channel, peerId, payload) => mesh.getConnectedPeerIds().includes(peerId) && mesh.send(channel, peerId, payload),
    onMessage: (channel, handler) => mesh.onMessage(channel, handler),
    getPeerIds: () => mesh.getConnectedPeerIds(),
    onPeersChange: (handler) => mesh.onPeersChange(handler),
    provenUserId: (peerId) => mesh.provenUserId(peerId),
  };
}

export const attachHostedPagesToMesh = (): void => { attachHostedHost(hostedMesh()); };

const DIAL_AGAIN_MS = 20_000;

/**
 * Reach the device a hosted page names, which the visitor has just agreed to,
 * and keep trying. Later tries respect the mesh's own backoff. Returns how to stop.
 * With 'link' the address alone names it, which a reload repeats.
 */
export function dialHost(peerId: string, intent: 'person' | 'link' = 'person'): () => void {
  const mesh = getSwarmMeshStandalone();
  const linked = () => mesh.getConnectedPeerIds().includes(peerId);
  if (!linked()) mesh.connectToPeer(peerId, intent);
  const timer = setInterval(() => { if (!linked()) mesh.dialViaBus(peerId, 'manual'); }, DIAL_AGAIN_MS);
  return () => clearInterval(timer);
}
