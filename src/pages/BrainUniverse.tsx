/**
 * BrainUniverse — global Brain (`/brain`). Thin wrapper that builds a
 * `lobbyVariant` for the shared `BrainUniverseScene`. When a live room is
 * active we bind to it so chat + Promote reference the user's broadcast.
 */
import { useEffect, useSyncExternalStore } from 'react';
import { useNavigate } from 'react-router-dom';
import BrainUniverseScene from '@/components/brain/BrainUniverseScene';
import { useAuth } from '@/hooks/useAuth';
import { useStreaming } from '@/hooks/useStreaming';
import { lobbyVariant } from '@/lib/brain/variants';
import { getFloatingLiveDock, setFloatingLiveDock, subscribeFloatingLiveDock } from '@/lib/streaming/floatingLiveDockStore';
import { isGameStream } from '@/lib/streaming/gameStream';
import { mayShareScreen } from '@/lib/streaming/liveRoom';
import { waitForCalm } from '@/lib/guardrails/sceneGate';

export default function BrainUniverse() {
  const navigate = useNavigate();
  const { activeRoom } = useStreaming();
  const { user } = useAuth();
  const dockedRoomId = useSyncExternalStore(subscribeFloatingLiveDock, getFloatingLiveDock, () => null)?.roomId;
  // Fetch the page "Leave" goes to ahead of time, so leaving after a long
  // stay never waits on the network, but only once the Brain has settled.
  useEffect(() => {
    const leaving = new AbortController();
    void waitForCalm('brain-game', leaving.signal).then((calm) => {
      if (calm) void import('./Explore').catch(() => { /* lazy route retries */ });
    });
    return () => leaving.abort();
  }, []);
  // A game's stream has no call to enter; going into the Brain ends the game.
  const room = isGameStream(activeRoom) ? null : activeRoom;
  const chatOpen = !!room && dockedRoomId === room.id;
  const variant = lobbyVariant({
    onLeave: () => navigate('/explore'),
    activeRoomId: room?.id,
    live: room ? {
      mayShareScreen: mayShareScreen(room, user?.id),
      chatOpen,
      toggleChat: () => setFloatingLiveDock(chatOpen ? null : { roomId: room.id, room, title: room.title }),
    } : undefined,
  });
  return <BrainUniverseScene variant={variant} />;
}