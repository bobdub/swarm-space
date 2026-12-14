import { useCallback, useEffect, useState } from 'react';
import {
  getDirectMessenger,
  onDirectMessengerChange,
  type DirectMessenger,
  type QPhase,
} from '@/lib/chat/directMessages';
import { getSwarmMeshStandalone } from '@/lib/p2p/swarmMesh.standalone';

/** The open link a user is reachable on: a live DM session first, else a connected library peer. */
function linkForUser(messenger: DirectMessenger, userId: string): string | undefined {
  const live = messenger.findPeerForUser(userId);
  if (live) return live;
  try {
    const mesh = getSwarmMeshStandalone();
    const connected = new Set(mesh.getConnectedPeerIds());
    return mesh.getLibrary().find((p) => p.userId === userId && connected.has(p.peerId))?.peerId;
  } catch {
    return undefined;
  }
}

export type EntangleRequestResult = 'sent' | 'offline' | 'unavailable';

/**
 * Q Encryption with one user from outside Messenger (their profile): the
 * phase of the link we hold with them, a request and the Un-entangle exit.
 */
export function useQEntanglement(userId: string | undefined) {
  const [messenger, setMessenger] = useState<DirectMessenger | null>(() => getDirectMessenger());
  const [phase, setPhase] = useState<QPhase>('base');

  useEffect(() => onDirectMessengerChange(setMessenger), []);

  useEffect(() => {
    if (!messenger || !userId) {
      setPhase('base');
      return;
    }
    const read = () => {
      const peerId = messenger.findPeerForUser(userId);
      setPhase(peerId ? messenger.getQStatus(peerId).phase : 'base');
    };
    read();
    return messenger.subscribe((e) => {
      if (e.type === 'q' || e.type === 'session' || e.type === 'rejected') read();
    });
  }, [messenger, userId]);

  const request = useCallback(async (): Promise<EntangleRequestResult> => {
    if (!messenger || !userId) return 'unavailable';
    const peerId = linkForUser(messenger, userId);
    if (!peerId) return 'offline';
    return (await messenger.requestEntanglement(peerId)) ? 'sent' : 'unavailable';
  }, [messenger, userId]);

  const unentangle = useCallback(async () => {
    if (!messenger || !userId) return;
    const peerId = messenger.findPeerForUser(userId);
    if (peerId) await messenger.unentangle(peerId);
  }, [messenger, userId]);

  return { phase, request, unentangle };
}
