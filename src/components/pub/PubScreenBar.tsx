/**
 * PubScreenBar — a small strip shown while something is on the pub's screen
 * and you are in the lounge: what it is, your own mute, and the remote.
 */
import { Tv, Volume2, VolumeX } from 'lucide-react';
import { joinPubScreen, setPubScreenPrefs, usePubScreenLocal } from '@/lib/pub/pubScreenLocal';
import { usePubScreen } from '@/lib/pub/pubScreenStore';
import { NO_LOOK } from '@/lib/brain/lookGuard';

export function PubScreenBar({ onOpen }: { onOpen: () => void }) {
  const state = usePubScreen();
  const { prefs, player } = usePubScreenLocal();
  if (!state?.videoId) return null;
  const silent = prefs.muted || prefs.volume === 0;
  return (
    <div
      {...NO_LOOK}
      data-testid="pub-screen-bar"
      className="fixed left-3 top-[calc(env(safe-area-inset-top,0px)+9.5rem)] z-40 flex max-w-[min(18rem,calc(100vw-1.5rem))] items-center gap-1 rounded-full border border-amber-400/50 bg-[hsla(25,55%,8%,0.92)] p-1 text-xs text-foreground sm:top-24"
    >
      <button
        type="button"
        onClick={() => setPubScreenPrefs(silent ? { muted: false, volume: prefs.volume || 70 } : { muted: true })}
        aria-label={silent ? 'Unmute the screen for you' : 'Mute the screen for you'}
        title={silent ? 'Unmute for you' : 'Mute for you'}
        className="rounded-full p-2 hover:bg-foreground/10"
      >
        {silent ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
      </button>
      <button type="button" onClick={onOpen} aria-label="Open the pub screen remote" className="flex min-w-0 items-center gap-1.5 rounded-full px-2 py-1.5 hover:bg-foreground/10">
        <Tv className="h-4 w-4 shrink-0 text-amber-200" />
        <span className="truncate">{player.title || 'Pub screen'}</span>
      </button>
      {/* Last in the row: it goes away by itself, and nothing may slide under the finger. */}
      {player.blocked && !prefs.hidden && (
        <button type="button" onClick={joinPubScreen} aria-label="Join the watch party with sound" className="shrink-0 rounded-full bg-amber-400 px-3 py-1.5 font-semibold text-black">
          Join
        </button>
      )}
    </div>
  );
}
