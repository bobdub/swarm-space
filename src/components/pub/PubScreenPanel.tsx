/**
 * PubScreenPanel — the remote for the pub's watch-party screen. The top half
 * changes the film for everyone in the lounge; "Just for you" changes only this
 * device.
 */
import { useEffect, useState } from 'react';
import { Eye, EyeOff, Pause, Play, Power, RotateCcw, SkipBack, SkipForward, Tv, Volume2, VolumeX, X } from 'lucide-react';
import {
  parseVideoInput,
  replayPubScreen,
  screenPosition,
  seekPubScreen,
  setPubScreenPlaying,
  showOnPubScreen,
  turnOffPubScreen,
  usePubScreen,
} from '@/lib/pub/pubScreenStore';
import { joinPubScreen, setPubScreenPrefs, usePubScreenLocal } from '@/lib/pub/pubScreenLocal';
import { getCurrentUser } from '@/lib/auth';
import { useScreenHolder } from '@/lib/pub/screenReservations';
import { NO_LOOK } from '@/lib/brain/lookGuard';
import { setBuilderRenderMode, useSkipsHeavyMedia } from '@/lib/brain/builderRenderModeStore';
import { ScreenReserve } from './ScreenReserve';

const SKIP_SEC = 10;

export function formatFilmTime(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

const ICON_BUTTON = 'rounded-full border border-foreground/25 p-2.5 text-foreground/80 hover:bg-foreground/10';

export function PubScreenPanel({ username, onClose }: { username: string; onClose: () => void }) {
  const state = usePubScreen();
  const { prefs, player } = usePubScreenLocal();
  const [link, setLink] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  /** Slider position while it is being dragged; the room follows on release. */
  const [drag, setDrag] = useState<number | null>(null);
  const [, tick] = useState(0);
  const on = !!state?.videoId;
  const holder = useScreenHolder();
  /** Somebody else has reserved the screen, so only what is "just for you" works. */
  const taken = !!holder && holder.ownerId !== getCurrentUser()?.id;

  useEffect(() => {
    if (!on) return;
    const timer = window.setInterval(() => tick((n) => n + 1), 500);
    return () => window.clearInterval(timer);
  }, [on]);

  const putOn = () => {
    const video = parseVideoInput(link);
    if (!video) { setProblem('Paste a YouTube link, such as youtube.com/watch?v=… or youtu.be/…'); return; }
    if (!showOnPubScreen(video.videoId, username, video.startSec)) { setProblem('Somebody has just reserved the screen.'); return; }
    setLink('');
    setProblem(null);
  };

  const duration = player.durationSec;
  const raw = state ? Math.max(0, screenPosition(state)) : 0;
  const position = duration > 0 ? Math.min(raw, duration) : raw;
  const release = () => {
    if (drag === null) return;
    seekPubScreen(drag, username);
    setDrag(null);
  };

  const skipsFilms = useSkipsHeavyMedia();
  return (
    <div
      data-testid="pub-screen-panel"
      role="dialog"
      aria-label="Pub screen remote"
      {...NO_LOOK}
      className="pointer-events-auto flex max-h-[min(70dvh,36rem)] w-[min(94vw,22rem)] flex-col gap-3 overflow-y-auto overscroll-contain rounded-2xl border border-amber-400/50 bg-[hsla(25,55%,8%,0.95)] p-4 text-foreground"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="flex items-center gap-1.5 text-sm font-bold text-amber-200"><Tv className="h-4 w-4" /> Pub screen</h2>
          <p className="text-xs text-muted-foreground">Everyone in the lounge sees and hears the same thing.</p>
        </div>
        <button type="button" onClick={onClose} aria-label="Put the remote down" className="rounded-full border border-foreground/25 p-1.5 text-foreground/70 hover:bg-foreground/10">
          <X className="h-4 w-4" />
        </button>
      </div>

      {skipsFilms && (
        <div role="note" className="flex flex-col gap-2 rounded-lg border border-amber-400/40 bg-black/30 p-2 text-xs">
          <p>Films only play in Game mode, which draws everything and asks more of this device.</p>
          <button type="button" onClick={() => setBuilderRenderMode('game')} className="self-start rounded-lg border border-amber-400/60 px-3 py-1.5 font-semibold text-amber-200 hover:bg-amber-400/10">
            Turn on Game mode
          </button>
        </div>
      )}

      {!taken && <form onSubmit={(e) => { e.preventDefault(); putOn(); }} className="flex flex-col gap-1.5">
        <label htmlFor="pub-screen-link" className="text-xs font-semibold">YouTube link</label>
        <div className="flex gap-2">
          <input
            id="pub-screen-link"
            value={link}
            onChange={(e) => { setLink(e.target.value); setProblem(null); }}
            placeholder="Paste a link"
            autoComplete="off"
            className="min-w-0 flex-1 rounded-lg border border-foreground/25 bg-black/40 px-3 py-2 text-base sm:text-sm"
          />
          <button type="submit" className="rounded-lg bg-amber-400 px-3 py-2 text-sm font-semibold text-black hover:bg-amber-300">Put it on</button>
        </div>
        {problem && <p role="alert" className="text-xs text-rose-300">{problem}</p>}
      </form>}

      {on && state && (
        <div className="flex flex-col gap-2 border-t border-foreground/15 pt-3">
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold">{player.title || 'Now showing'}</p>
            <p className="truncate text-xs text-muted-foreground">Last changed by {state.byName}</p>
          </div>
          {player.error && <p role="alert" className="text-xs text-rose-300">{player.error}</p>}
          {!player.live && duration > 0 && !player.error && (
            <div className="flex items-center gap-2 text-xs tabular-nums text-foreground/80">
              <span>{formatFilmTime(drag ?? position)}</span>
              <input
                type="range"
                min={0}
                max={Math.floor(duration)}
                step={1}
                value={Math.floor(drag ?? position)}
                disabled={taken}
                onChange={(e) => setDrag(Number(e.target.value))}
                onPointerUp={release}
                onKeyUp={release}
                onBlur={release}
                aria-label="Position in the video"
                className="min-w-0 flex-1 accent-amber-400"
              />
              <span>{formatFilmTime(duration)}</span>
            </div>
          )}
          {!taken && <div className="flex items-center gap-2">
            {player.finished ? (
              <button type="button" onClick={() => replayPubScreen(username)} aria-label="Play it again" title="Play it again" className={ICON_BUTTON}><RotateCcw className="h-4 w-4" /></button>
            ) : (
              <>
                {!player.live && <button type="button" onClick={() => seekPubScreen(position - SKIP_SEC, username)} aria-label="Back 10 seconds" title="Back 10 seconds" className={ICON_BUTTON}><SkipBack className="h-4 w-4" /></button>}
                <button type="button" onClick={() => setPubScreenPlaying(!state.playing, username)} aria-label={state.playing ? 'Pause for everyone' : 'Play for everyone'} title={state.playing ? 'Pause for everyone' : 'Play for everyone'} className={ICON_BUTTON}>
                  {state.playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
                </button>
                {!player.live && <button type="button" onClick={() => seekPubScreen(position + SKIP_SEC, username)} aria-label="Forward 10 seconds" title="Forward 10 seconds" className={ICON_BUTTON}><SkipForward className="h-4 w-4" /></button>}
              </>
            )}
            <button type="button" onClick={() => turnOffPubScreen(username)} className="ml-auto flex items-center gap-1.5 rounded-full border border-rose-400/50 px-3 py-2 text-xs font-semibold text-rose-200 hover:bg-rose-500/15">
              <Power className="h-3.5 w-3.5" /> Turn off
            </button>
          </div>}
        </div>
      )}

      <ScreenReserve username={username} />

      <div className="flex flex-col gap-2 border-t border-foreground/15 pt-3">
        <p className="text-xs font-semibold">Just for you</p>
        {player.blocked && !prefs.hidden && (
          <button type="button" onClick={joinPubScreen} className="rounded-lg bg-amber-400 px-3 py-2 text-sm font-semibold text-black">Join with sound</button>
        )}
        <div className="flex items-center gap-2">
          <button type="button" onClick={() => setPubScreenPrefs({ muted: !prefs.muted })} aria-label={prefs.muted ? 'Unmute for you' : 'Mute for you'} className={ICON_BUTTON}>
            {prefs.muted || prefs.volume === 0 ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
          </button>
          <input
            type="range"
            min={0}
            max={100}
            value={prefs.muted ? 0 : prefs.volume}
            onChange={(e) => setPubScreenPrefs({ volume: Number(e.target.value), muted: false })}
            aria-label="Your volume"
            className="min-w-0 flex-1 accent-amber-400"
          />
          <button type="button" onClick={() => setPubScreenPrefs({ hidden: !prefs.hidden })} aria-pressed={prefs.hidden} aria-label={prefs.hidden ? 'Show the screen for you' : 'Hide the screen for you'} title={prefs.hidden ? 'Show the screen for you' : 'Hide the screen for you'} className={ICON_BUTTON}>
            {prefs.hidden ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
          </button>
        </div>
      </div>
    </div>
  );
}
