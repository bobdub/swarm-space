import { useEffect } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { ArcadeScreens } from '@/components/arcade/ArcadeScreens';
import { TopNavigationBar } from '@/components/TopNavigationBar';
import { useAuthReady } from '@/hooks/useAuthReady';
import { arcadePath, sharedBy } from '@/lib/arcade/arcadePath';
import { dialHost } from '@/lib/arcade/arcadeMesh';
import { noteAddress } from '@/lib/p2p/linkVisit';
import { loadOrCreateNodeId } from '@/lib/p2p/nodeIdentity';
import { ensureGuestIdentity } from '@/lib/preview/guestMode';

/** `/arcade`: the games of the arcade above the bar, for whoever isn't walking there. `/arcade/<game>` is the link to share one. */
export default function Arcade() {
  const { address = '' } = useParams();
  const { pathname, hash } = useLocation();
  const navigate = useNavigate();
  const { user, isReady } = useAuthReady();
  const from = sharedBy(hash);

  // Whoever follows a shared link meets the device it names, which has the game's listing.
  const newcomer = !!from && isReady && !user;
  useEffect(() => {
    if (newcomer) void ensureGuestIdentity().catch((error) => console.warn('[arcade] guest access could not be opened', error));
  }, [newcomer]);
  const met = !!user;
  useEffect(() => {
    noteAddress(pathname + hash);
    if (from && met && from !== `peer-${loadOrCreateNodeId()}`) return dialHost(from, 'link');
  }, [from, met, pathname, hash]);

  return (
    <div className="min-h-screen">
      <TopNavigationBar />
      <main className="mx-auto w-full max-w-3xl space-y-6 px-3 pb-24 pt-4">
        {!address && (
          <header>
            <h1 className="text-lg font-semibold tracking-tight">Arcade</h1>
            <p className="text-sm text-foreground/70">Games by members and the house. The arcade itself is upstairs in the bar, in the Brain.</p>
          </header>
        )}
        <ArcadeScreens at={address} onGo={(at) => navigate(arcadePath(at))} />
      </main>
    </div>
  );
}
