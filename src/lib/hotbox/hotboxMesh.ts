/** HotBox Shares over the app's mesh, on direct links only. */
import { getSwarmMeshStandalone } from '@/lib/p2p/swarmMesh.standalone';
import { attachHotBoxHost } from './hotboxHost';
import type { HotBoxMesh } from './hotboxWire';

export function hotBoxMesh(): HotBoxMesh {
  const mesh = getSwarmMeshStandalone();
  return {
    send: (channel, peerId, payload) => mesh.send(channel, peerId, payload),
    onMessage: (channel, handler) => mesh.onMessage(channel, handler),
    getPeerIds: () => mesh.getConnectedPeerIds(),
    onPeersChange: (handler) => mesh.onPeersChange(handler),
  };
}

/** Returns how to let go. */
export const attachHotBoxToMesh = (): (() => void) => attachHotBoxHost(hotBoxMesh());
