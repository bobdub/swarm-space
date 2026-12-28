/**
 * BrainUniverse — global Brain (`/brain`). Thin wrapper that builds a
 * `lobbyVariant` for the shared `BrainUniverseScene`. When a live room is
 * active we bind to it so chat + Promote reference the user's broadcast.
 */
import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import BrainUniverseScene from '@/components/brain/BrainUniverseScene';
import { useStreaming } from '@/hooks/useStreaming';
import { lobbyVariant } from '@/lib/brain/variants';
import { isGameStream } from '@/lib/streaming/gameStream';
import { waitForCalm } from '@/lib/guardrails/sceneGate';

export default function BrainUniverse() {
  const navigate = useNavigate();
  const { activeRoom } = useStreaming();
  // Fetch the page "Leave" goes to ahead of time, so leaving after a long
  // stay never waits on the network, but only once the Brain has settled.
  useEffect(() => {
    const leaving = new AbortController();
    void waitForCalm('brain-game', leaving.signal).then((calm) => {
      if (calm) void import('./Explore').catch(() => { /* lazy route retries */ });
    });
    return () => leaving.abort();
  }, []);
  const variant = lobbyVariant({
    onLeave: () => navigate('/explore'),
    // A game's stream has no call to enter; going into the Brain ends the game.
    activeRoomId: isGameStream(activeRoom) ? undefined : activeRoom?.id,
  });
  return <BrainUniverseScene variant={variant} />;
}