/**
 * EpisodeFilm — DWMW playing on the bunk room's own screen, and over the whole
 * window only when the player presses Maximize.
 *
 * It is one frame throughout: a dialog that lies on the screen until it is
 * opened as a modal. Moving the frame or making another would start the episode
 * again. YouTube loads only while this is mounted, and taking it away stops it.
 * Watching earns nothing and is not recorded: YouTube forbids rewarding views.
 */
import { useEffect, useRef, useState } from 'react';
import { Html } from '@react-three/drei';
import { CSS_H, CSS_W, CUTOUT, CanvasAboveFilm, filmScale } from '@/components/brain/filmWindow';
import { DWMW_CHANNEL, episodesPlayerUrl } from '@/lib/raven/screenings';
import { cn } from '@/lib/utils';

export type ScreenState = 'off' | 'on' | 'max';

interface FilmProps {
  max: boolean;
  onScreen: (screen: ScreenState) => void;
}

export function EpisodeFilm({ width, height, ...film }: FilmProps & { width: number; height: number }) {
  // Drei would hide the whole label behind the camera, the maximized film with it.
  const [behind, setBehind] = useState(false);
  return (
    <>
      <CanvasAboveFilm />
      <mesh material={CUTOUT}>
        <planeGeometry args={[width, height]} />
      </mesh>
      <Html transform scale={filmScale(width)} zIndexRange={[0, 0]} onOcclude={setBehind}>
        <EpisodeFrame {...film} behind={behind} />
      </Html>
    </>
  );
}

const BUTTON = 'min-h-11 rounded-lg border border-[#6b5230] bg-[#2d241a] px-4 font-semibold text-[#ffd9a0]';

export function EpisodeFrame({ max, behind = false, onScreen }: FilmProps & { behind?: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    const d = dialog.current;
    if (!max || !d) return;
    d.showModal();
    // Not the link: a stray key must not open another tab.
    d.querySelector('button')?.focus();
    return () => d.close();
  }, [max]);

  // A click on the film moves the keyboard into YouTube's frame, and you could
  // no longer walk. Take it straight back; the click still counts.
  useEffect(() => {
    if (max) return;
    const onBlur = () => {
      if (document.activeElement === frame.current) window.setTimeout(() => { frame.current?.blur(); window.focus(); }, 0);
    };
    window.addEventListener('blur', onBlur);
    return () => window.removeEventListener('blur', onBlur);
  }, [max]);

  return (
    <dialog
      ref={dialog}
      data-no-look={max || undefined}
      role={max ? undefined : 'group'}
      aria-label={`${DWMW_CHANNEL.name} on The Raven’s screen`}
      // Esc and a phone's back button put it back on the ship's screen, still playing.
      onCancel={(e) => { e.preventDefault(); onScreen('on'); }}
      onClose={() => { if (max) onScreen('on'); }}
      // Keys pressed here never work the ship; the scene's walking keys skip an open dialog themselves.
      onKeyDown={(e) => e.stopPropagation()}
      style={max ? undefined : { width: CSS_W, height: CSS_H }}
      className={cn(
        'm-0 max-h-none max-w-none flex-col border-0 text-[#f6ecd9]',
        max ? 'fixed inset-0 flex h-dvh w-screen gap-3 bg-[#050302] p-3 backdrop:bg-[#050302]'
          : cn('static overflow-hidden bg-black p-0', behind ? 'hidden' : 'flex'),
      )}
    >
      {max && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <strong className="text-[#e9a94c]">{DWMW_CHANNEL.name}</strong>
          <div className="flex flex-wrap items-center gap-2">
            <a href={DWMW_CHANNEL.url} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center px-2 underline">
              Open the channel on YouTube
            </a>
            <button type="button" onClick={() => onScreen('on')} className={BUTTON}>Back to the ship</button>
            <button type="button" onClick={() => onScreen('off')} className={BUTTON}>Turn off</button>
          </div>
        </div>
      )}
      <iframe
        ref={frame}
        className="min-h-0 w-full flex-1 border-0 bg-black"
        src={episodesPlayerUrl(DWMW_CHANNEL, true)}
        title={`${DWMW_CHANNEL.name} episodes on YouTube`}
        allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
        allowFullScreen
        referrerPolicy="strict-origin-when-cross-origin"
      />
      {max && (
        <p className="text-sm text-[#d2bf9f]">
          All {DWMW_CHANNEL.episodes.length} episodes, oldest first. They play from YouTube, so it sees that you’re watching. It never sees your goals or stars. Watching earns no stars.
        </p>
      )}
    </dialog>
  );
}
