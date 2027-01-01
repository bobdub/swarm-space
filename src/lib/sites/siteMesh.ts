/** Attaches site sync to the app's mesh, and returns how to let go. Loaded once at boot, away from the first paint. */
import { getSwarmMeshStandalone } from '@/lib/p2p/swarmMesh.standalone';
import { wireSiteSync } from './siteSync';

export function attachSiteSyncToMesh(): () => void {
  const mesh = getSwarmMeshStandalone();
  return wireSiteSync({
    send: (channel, peerId, payload) => mesh.send(channel, peerId, payload),
    onMessage: (channel, handler) => mesh.onMessage(channel, handler),
    getPeerIds: () => [...mesh.getConnectedPeerIds(), ...mesh.getRelayedPeerIds()],
    onPeersChange: (handler) => {
      const stops = [mesh.onPeersChange(handler), mesh.onRelayChange(handler)];
      return () => { for (const stop of stops) stop(); };
    },
  });
}
