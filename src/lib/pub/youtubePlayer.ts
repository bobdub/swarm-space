/**
 * youtubePlayer — drives an embedded YouTube player over postMessage.
 *
 * This is the message protocol YouTube's own IFrame API uses. It is spoken
 * directly so that no YouTube script ever runs in this page, where the
 * member's keys live: YouTube stays inside its sandboxed frame.
 */
import { youtubeEmbedUrl } from '@/lib/blogging/youtube';

const YT_ORIGIN = 'https://www.youtube.com';

/** Player states as YouTube numbers them. */
export const YT = { UNSTARTED: -1, ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5 } as const;

export interface YouTubeSnapshot {
  ready: boolean;
  state: number;
  /** Position at `timeAt`. */
  time: number;
  /** `performance.now()` when `time` was reported. */
  timeAt: number;
  duration: number;
  title: string;
  videoId: string;
  live: boolean;
  error: number | null;
}

export function youtubePlayerSrc(videoId: string, startSec = 0): string {
  const params = new URLSearchParams({
    enablejsapi: '1',
    origin: window.location.origin,
    controls: '0',
    disablekb: '1',
    fs: '0',
    playsinline: '1',
    rel: '0',
    iv_load_policy: '3',
  });
  if (startSec >= 1) params.set('start', String(Math.floor(startSec)));
  return `${youtubeEmbedUrl(videoId)}?${params}`;
}

/** Plain words for YouTube's error codes. */
export function youtubeErrorText(code: number): string {
  if (code === 101 || code === 150) return "The owner of this video doesn't allow it to play outside YouTube.";
  if (code === 100) return 'This video is private or has been removed.';
  if (code === 2) return "That isn't a video YouTube recognises.";
  return `YouTube couldn't play this video (error ${code}).`;
}

export class YouTubePlayer {
  readonly snap: YouTubeSnapshot = {
    ready: false, state: YT.UNSTARTED, time: 0, timeAt: 0, duration: 0, title: '', videoId: '', live: false, error: null,
  };
  private hello: number;

  constructor(private readonly frame: HTMLIFrameElement, private readonly onChange: (snap: YouTubeSnapshot) => void) {
    window.addEventListener('message', this.onMessage);
    // The frame only answers once its own script is up, so keep knocking.
    this.hello = window.setInterval(() => this.post({ event: 'listening' }), 400);
  }

  dispose(): void {
    window.removeEventListener('message', this.onMessage);
    window.clearInterval(this.hello);
  }

  command(func: 'playVideo' | 'pauseVideo' | 'mute' | 'unMute'): void;
  command(func: 'setVolume', volume: number): void;
  command(func: 'seekTo', seconds: number, allowSeekAhead: boolean): void;
  command(func: 'addEventListener', event: string): void;
  command(func: string, ...args: unknown[]): void {
    this.post({ event: 'command', func, args });
  }

  /** The position now, carried forward from the last report while playing. */
  position(now: number = performance.now()): number {
    const { state, time, timeAt } = this.snap;
    return state === YT.PLAYING ? time + (now - timeAt) / 1000 : time;
  }

  private post(message: Record<string, unknown>) {
    this.frame.contentWindow?.postMessage(JSON.stringify({ ...message, id: 'pub-screen', channel: 'widget' }), YT_ORIGIN);
  }

  private onMessage = (e: MessageEvent) => {
    if (e.origin !== YT_ORIGIN || e.source !== this.frame.contentWindow || typeof e.data !== 'string') return;
    let msg: { event?: string; info?: unknown };
    try { msg = JSON.parse(e.data); } catch { return; }
    if (!msg || typeof msg !== 'object') return;
    const snap = this.snap;
    if (!snap.ready && (msg.event === 'onReady' || msg.event === 'initialDelivery' || msg.event === 'alreadyInitialized')) {
      snap.ready = true;
      window.clearInterval(this.hello);
      this.command('addEventListener', 'onStateChange');
      this.command('addEventListener', 'onError');
    }
    if (msg.event === 'onStateChange' && typeof msg.info === 'number') this.setState(msg.info);
    if (msg.event === 'onError' && Number.isFinite(Number(msg.info))) snap.error = Number(msg.info);
    if ((msg.event === 'infoDelivery' || msg.event === 'initialDelivery') && msg.info && typeof msg.info === 'object') {
      const info = msg.info as { playerState?: unknown; currentTime?: unknown; duration?: unknown; videoData?: { title?: unknown; isLive?: unknown; video_id?: unknown } };
      if (typeof info.currentTime === 'number') { snap.time = info.currentTime; snap.timeAt = performance.now(); }
      if (typeof info.playerState === 'number') this.setState(info.playerState);
      if (typeof info.duration === 'number') snap.duration = info.duration;
      if (info.videoData) {
        if (typeof info.videoData.title === 'string') snap.title = info.videoData.title.slice(0, 200);
        if (typeof info.videoData.video_id === 'string') snap.videoId = info.videoData.video_id;
        snap.live = info.videoData.isLive === true;
      }
    }
    this.onChange(snap);
  };

  private setState(state: number) {
    if (state === this.snap.state) return;
    // Hold the carried-forward position across the change.
    this.snap.time = this.position();
    this.snap.timeAt = performance.now();
    this.snap.state = state;
  }
}
