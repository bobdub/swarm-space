import { useCallback, useEffect, useMemo, useState } from 'react';
import type { AvPerson } from '@/components/av/avPeople';
import { useCallPeople } from '@/components/av/useCallPeople';
import { useAuth } from '@/hooks/useAuth';
import { useStreaming } from '@/hooks/useStreaming';
import { callRoomOf, gameWatchers, isGameStream } from '@/lib/streaming/gameStream';
import { isRoomHost, mayShareScreen } from '@/lib/streaming/liveRoom';
import { getRoomPresences } from '@/lib/streaming/webrtcSignalingBridge.standalone';
import { getWebRTCManager } from '@/lib/webrtc/manager';
import type { StreamRoom } from '@/types/streaming';

const RECHECK_MS = 1000;
const NOBODY: Record<string, { name: string; role: 'host' | 'guest' }> = {};

/** A live room as this device sees it: who is on stage, how many are linked, and this person's part in it. */
export function useLiveStage(room: StreamRoom) {
  const { user } = useAuth();
  const { activeRoom } = useStreaming();
  // By this device's own joining: the same account elsewhere is only watching.
  const onStage = activeRoom?.id === room.id;
  const isHost = onStage && isRoomHost(room, user?.id);

  const callRoom = callRoomOf(room);
  const isGame = isGameStream(room);

  const [inRoom, setInRoom] = useState(false);
  const [linked, setLinked] = useState(0);
  const [watchers, setWatchers] = useState(0);
  const [guests, setGuests] = useState(0);
  // Peers whose screen the streamer has not allowed.
  const [noScreen, setNoScreen] = useState('');
  const [selfMuted, setSelfMuted] = useState(true);
  // Stage people by mesh peer id. The room lists accounts; presence says which peer each one is.
  const [stagePeers, setStagePeers] = useState(NOBODY);
  useEffect(() => {
    if (!user) return;
    const manager = getWebRTCManager(user.id, user.username);
    const refresh = () => {
      const here = manager.getCurrentRoom()?.id === callRoom;
      setInRoom(here);
      setSelfMuted(!manager.hasLiveAudioTrack() || manager.isSelfMuted());
      setLinked(here ? manager.connectedPeerCount() : 0);
      setWatchers(here && isGame ? gameWatchers(callRoom).length : 0);
      const presences = here ? getRoomPresences(callRoom) : [];
      // By what each says of itself: the list of accounts in the room lags behind.
      setGuests(presences.filter((p) => p.userId && !p.watching && !isRoomHost(room, p.userId)).length);
      setNoScreen(isGame ? '' : presences.filter((p) => p.userId && !mayShareScreen(room, p.userId)).map((p) => p.peerId).sort().join('|'));
      const next: typeof NOBODY = {};
      for (const p of presences) {
        if (!p.userId) continue;
        const host = isRoomHost(room, p.userId);
        if (host || room.participants.some((who) => who.userId === p.userId)) {
          next[p.peerId] = { name: p.username ?? '', role: host ? 'host' : 'guest' };
        }
      }
      setStagePeers((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
    };
    refresh();
    const off = manager.onMessage(refresh);
    const timer = window.setInterval(refresh, RECHECK_MS);
    return () => { off(); window.clearInterval(timer); };
  }, [user, room, callRoom, isGame]);

  const names = useMemo(() => Object.fromEntries(
    Object.entries(stagePeers).filter(([, p]) => p.name).map(([id, p]) => [id, p.role === 'host' ? `${p.name} · host` : p.name]),
  ), [stagePeers]);
  const call = useCallPeople(names, selfMuted);

  // Watchers have nothing to show, so they are counted and not drawn. The host comes first.
  const people = useMemo<AvPerson[]>(() => {
    if (!inRoom) return [];
    // The board knows who plays, and draws nobody else.
    if (isGame) return call.people.filter((p) => !p.isSelf);
    const refused = new Set(noScreen.split('|'));
    const rank = (p: AvPerson) => (stagePeers[p.id]?.role === 'host' ? 0 : 1);
    return call.people
      .map((p) => (p.screen && refused.has(p.id) ? { ...p, screen: null } : p))
      .filter((p) => (p.isSelf ? onStage : !!(stagePeers[p.id] || p.camera || p.screen)))
      .sort((a, b) => rank(a) - rank(b));
  }, [call.people, inRoom, isGame, noScreen, onStage, stagePeers]);

  const resync = useCallback(() => {
    if (!user) return;
    const manager = getWebRTCManager(user.id, user.username);
    for (const p of people) if (!p.isSelf) void manager.resyncPeer(p.id).catch(() => {});
  }, [people, user]);

  // Someone linked who has not said who they are yet counts as watching.
  const present = isGame ? Math.max(0, linked - watchers) : Math.min(guests, linked);

  return {
    people,
    onStage,
    isHost,
    connected: linked > 0,
    /**
     * Everyone linked over WebRTC but the streamer. The streamer counts their
     * own links; for anyone else the link to the streamer stands for themselves.
     * Before connecting it is what the streamer's device last reported.
     * In a game most links are to its players, so onlookers say what they are.
     */
    viewers: isGame && inRoom ? watchers : linked > 0 || isHost ? linked : room.viewerCount ?? 0,
    /** Joined the room, the streamer not counted. */
    present,
    /** Looking on without having joined. */
    watching: isGame ? watchers : linked - present,
    mayShareScreen: onStage && mayShareScreen(room, user?.id),
    isSharing: call.isSharing,
    choosingScreen: call.choosingScreen,
    toggleScreen: call.toggleScreen,
    resync,
  };
}

export type LiveStageState = ReturnType<typeof useLiveStage>;
