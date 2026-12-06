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

export default function BrainUniverse() {
  const navigate = useNavigate();
  const { activeRoom } = useStreaming();
  // Fetch the page "Leave" goes to while the connection is fresh, so
  // leaving after a long stay never waits on the network.
  useEffect(() => {
    void import('./Explore').catch(() => { /* lazy route retries */ });
  }, []);
  const variant = lobbyVariant({
    onLeave: () => navigate('/explore'),
    activeRoomId: activeRoom?.id,
  });
  return <BrainUniverseScene variant={variant} />;
}