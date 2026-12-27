import { useEffect, useSyncExternalStore } from 'react';
import { useLocation } from 'react-router-dom';
import { useAuthReady } from '@/hooks/useAuthReady';
import { useP2PContext } from '@/contexts/P2PContext';
import { dialBrainInviteFirst, resolveInviteLocation, getBrainInviteState, markBrainInviteSynced, prepareBrainInvite, shelveBrainInvite, subscribeBrainInvite, updateBrainInviteConnection } from '@/lib/p2p/brainInvite';
import { mayStartNetwork } from '@/lib/p2p/connectionState';
import { noteAddress } from '@/lib/p2p/linkVisit';
import { isGuestUser } from '@/lib/preview/guestAccess';

/** The guest whose network this page load already started. */
let guestStarted: string | null = null;

/** Handles navigation into invites when signaling was already initialized. */
export function BrainInviteConnection() {
  const { pathname, hash } = useLocation();
  const { user, isReady } = useAuthReady();
  const { stats, isEnabled, isConnecting, enable, connectToPeer, getPeerId, isPeerBlocked, getActivePeerConnections } = useP2PContext();
  const invite = useSyncExternalStore(subscribeBrainInvite, getBrainInviteState);
  useEffect(() => {
    noteAddress(pathname + hash);
    prepareBrainInvite(pathname, hash);
  }, [pathname, hash]);
  // Signing in switches a member's network on; nothing did so for a guest, who
  // stayed out of the lobby and heard no knocks outside the Brain, chat and
  // roleplay. Once per guest and page load, and not after they turned it off.
  const guest = isGuestUser(user) ? user : null;
  useEffect(() => {
    if (!isReady || !guest || guestStarted === guest.id || isEnabled || isConnecting) return;
    if (!mayStartNetwork(Date.parse(guest.createdAt) || 0)) return;
    guestStarted = guest.id;
    void enable().catch(() => { guestStarted = null; });
  }, [isReady, guest, isEnabled, isConnecting, enable]);
  useEffect(() => {
    // Until auth/guest identity resolves, the invite stays buffered in its
    // "starting" phase; this effect re-runs as soon as `user` appears.
    if (!resolveInviteLocation(pathname, hash) || !isReady || !user) return;
    if (!isEnabled) {
      if (isConnecting) return;
      if (mayStartNetwork()) void enable().catch(() => updateBrainInviteConnection(false));
      else shelveBrainInvite();
      return;
    }
    const check = () => {
      // Startup consumes this first; this path only dials an unconsumed invite.
      // While the mesh is still connecting, the dial is queued until online.
      if (!isConnecting && (stats.status === 'online' || stats.status === 'waiting' || stats.status === 'connecting')) dialBrainInviteFirst({ pathname, hash, selfId: getPeerId(), isBlocked: isPeerBlocked,
        dial: peerId => getActivePeerConnections().some(peer => peer.peerId === peerId) || connectToPeer(peerId, { manual: true, source: 'brain-invite' }) });
      const target = getBrainInviteState().peerId;
      const detail = target ? getActivePeerConnections().find(peer => peer.peerId === target) : undefined;
      updateBrainInviteConnection(Boolean(detail));
      // "Syncing" ends when the host's identity/presence has resolved — or
      // after a grace window so a quiet host doesn't hold the banner forever.
      const current = getBrainInviteState();
      if (current.phase === 'syncing' && current.connectedAt) {
        const named = Boolean(detail?.profile?.username || detail?.profile?.displayName || detail?.userId);
        if (named || Date.now() - current.connectedAt >= 12_000) markBrainInviteSynced();
      }
    };
    check();
    const timer = window.setInterval(check, 1000);
    return () => window.clearInterval(timer);
  }, [pathname, hash, user, isReady, isEnabled, isConnecting, stats.status, enable, connectToPeer, getPeerId, isPeerBlocked, getActivePeerConnections, invite.startedAt]);
  return null;
}