/** The strip shown while a Lab picture is in hand, waiting for a wall. */
import { useEffect, useSyncExternalStore } from 'react';
import { LabPictureThumb } from '@/components/world/LabPictureView';
import { getPictureInHand, setPictureInHand, subscribePictureInHand } from '@/lib/world/pictureHanging';

export function HangPictureBar() {
  const held = useSyncExternalStore(subscribePictureInHand, getPictureInHand);
  useEffect(() => {
    if (!held) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setPictureInHand(null); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [held]);
  // Leaving the Brain puts the picture away.
  useEffect(() => () => setPictureInHand(null), []);
  if (!held) return null;
  return (
    <div className="pointer-events-none absolute left-1/2 top-16 z-40 w-max max-w-[94vw] -translate-x-1/2" data-testid="hang-picture-bar">
      <div className="pointer-events-auto flex items-center gap-2 rounded-full border border-primary/50 bg-[hsla(265,70%,8%,0.85)] py-1 pl-2 pr-1 text-xs text-foreground shadow-md backdrop-blur">
        <LabPictureThumb picture={held.picture} className="h-7 w-auto rounded-sm" />
        <span className="min-w-0 truncate">Hanging {held.name}: tap one of your walls</span>
        <button
          type="button"
          onClick={() => setPictureInHand(null)}
          aria-label="Put the picture away"
          className="h-7 w-7 shrink-0 rounded-full text-rose-300 hover:bg-foreground/10"
        >
          ✕
        </button>
      </div>
    </div>
  );
}
