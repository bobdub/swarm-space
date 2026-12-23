/**
 * EpisodeCinema — the bunk room's DWMW screen, playing over the whole window.
 * YouTube loads only while this is open, and closing it stops the episode.
 * Watching earns nothing and is not recorded: YouTube forbids rewarding views.
 */
import { useEffect, useRef } from 'react';
import { DWMW_CHANNEL, episodesPlayerUrl } from '@/lib/raven/screenings';

export function EpisodeCinema({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = dialog.current;
    if (!d || d.open) return;
    d.showModal();
    // Not the link: a stray key must not open another tab.
    d.querySelector('button')?.focus();
  }, []);
  return (
    <dialog
      ref={dialog}
      data-no-look="true"
      aria-label={`${DWMW_CHANNEL.name} on The Raven’s screen`}
      onClose={onClose}
      // Keys pressed here never work the ship; the scene's walking keys skip an open dialog themselves.
      onKeyDown={(e) => e.stopPropagation()}
      className="fixed inset-0 m-0 h-dvh max-h-none w-screen max-w-none flex-col gap-3 border-0 bg-[#050302] p-3 text-[#f6ecd9] backdrop:bg-[#050302] open:flex"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong className="text-[#e9a94c]">{DWMW_CHANNEL.name}</strong>
        <div className="flex flex-wrap items-center gap-2">
          <a href={DWMW_CHANNEL.url} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center px-2 underline">
            Open the channel on YouTube
          </a>
          <button type="button" onClick={() => dialog.current?.close()} className="min-h-11 rounded-lg border border-[#6b5230] bg-[#2d241a] px-4 font-semibold text-[#ffd9a0]">
            Back to the ship
          </button>
        </div>
      </div>
      <iframe
        className="min-h-0 w-full flex-1 border-0 bg-black"
        src={episodesPlayerUrl(DWMW_CHANNEL, true)}
        title={`${DWMW_CHANNEL.name} episodes on YouTube`}
        allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
        allowFullScreen
        referrerPolicy="strict-origin-when-cross-origin"
      />
      <p className="text-sm text-[#d2bf9f]">
        All {DWMW_CHANNEL.episodes.length} episodes, oldest first. They play from YouTube, so it sees that you’re watching. It never sees your goals or stars. Watching earns no stars.
      </p>
    </dialog>
  );
}
