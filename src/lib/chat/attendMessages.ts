/**
 * Receives direct messages for whoever is signed in, whether or not a chat is open: in the app's page (NetworkChatHost), and in
 * SwarmOS's engine while no page is on the mesh (os/node/src/engine.ts). Returns how to let go of the mesh, which leaves the messenger.
 */
import { isWalletExplicitlyLocked, WALLET_LOCK_EVENT } from '@/lib/auth';
import type { StandaloneSwarmMesh } from '@/lib/p2p/swarmMesh.standalone';
import { startDirectMessages, type DirectMessageRecord } from './directMessages';
import { readReaction } from './reactions';

interface Attended {
  userId: string;
  displayName: string;
  identityKey?: string;
  /** Somebody wrote a line. `name` is who they said they are. */
  onLine: (line: DirectMessageRecord, name: string | undefined) => void;
}

export function attendDirectMessages(
  mesh: Pick<StandaloneSwarmMesh, 'getPeerId' | 'getConnectedPeerIds' | 'send' | 'onMessage' | 'onPeersChange'>,
  { onLine, ...identity }: Attended,
): () => void {
  const messenger = startDirectMessages(mesh, identity);
  const offLines = messenger.subscribe((e) => {
    if (e.type === 'message' && e.record.senderId !== identity.userId && !readReaction(e.record.text)) {
      onLine(e.record, messenger.getSession(e.record.peerId)?.displayName);
    }
  });
  // A link that comes back re-handshakes, so lines that failed while it
  // was down are re-sent in both directions.
  let known = new Set(mesh.getConnectedPeerIds());
  const offPeers = mesh.onPeersChange(() => {
    const now = new Set(mesh.getConnectedPeerIds());
    for (const peerId of now) if (!known.has(peerId)) void messenger.refresh(peerId);
    known = now;
  });
  // Unlocking resumes direct messages: both sides re-send what waited.
  const onLockChange = () => {
    if (!isWalletExplicitlyLocked()) void messenger.resume();
  };
  window.addEventListener(WALLET_LOCK_EVENT, onLockChange);
  window.addEventListener('storage', onLockChange);
  return () => {
    offLines();
    offPeers();
    window.removeEventListener(WALLET_LOCK_EVENT, onLockChange);
    window.removeEventListener('storage', onLockChange);
  };
}
