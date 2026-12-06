/**
 * A short recorded sound (a file under `public/sounds/`) decoded once into
 * an AudioContext the caller owns, then played from memory. Used by the chat
 * chirp and the notification roar so neither opens its own context.
 */

/** Peak of the shipped recordings: they are normalised to -1 dBFS. */
const RECORDING_PEAK = 0.89;

export interface RecordedSound {
  readonly url: string;
  /** Fetch and decode once; null (and a later call may retry) on failure. */
  load(ctx: AudioContext): Promise<AudioBuffer | null>;
  /** True once decoded and ready to play without waiting. */
  isReady(): boolean;
  /** Play now if decoded; returns false (and starts loading) when not. */
  play(ctx: AudioContext): boolean;
  /** Test hook: forget the decoded sound. */
  reset(): void;
}

/** Resolve a path under `public/` against the app's base URL. */
export function publicSoundUrl(file: string): string {
  const base = (import.meta.env?.BASE_URL as string | undefined) ?? '/';
  return `${base.endsWith('/') ? base : `${base}/`}sounds/${file}`;
}

/**
 * @param peakGain output peak (0..1) the recording is scaled to, so a sound
 *   sits at a known level whatever it was mastered at.
 */
export function createRecordedSound(url: string, peakGain: number, tag = 'sound'): RecordedSound {
  let buffer: AudioBuffer | null = null;
  let pending: Promise<AudioBuffer | null> | null = null;
  const gain = peakGain / RECORDING_PEAK;

  const load = (ctx: AudioContext): Promise<AudioBuffer | null> => {
    if (buffer) return Promise.resolve(buffer);
    if (pending) return pending;
    pending = (async () => {
      try {
        const res = await fetch(url);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        buffer = await ctx.decodeAudioData(await res.arrayBuffer());
        return buffer;
      } catch (err) {
        try { console.debug(`[${tag}] could not load ${url}`, err); } catch { /* ignore */ }
        return null;
      } finally {
        pending = null;
      }
    })();
    return pending;
  };

  return {
    url,
    load,
    isReady: () => buffer !== null,
    play(ctx) {
      if (!buffer) { void load(ctx); return false; }
      const src = ctx.createBufferSource();
      const out = ctx.createGain();
      src.buffer = buffer;
      out.gain.value = gain;
      src.connect(out).connect(ctx.destination);
      src.onended = () => { try { out.disconnect(); } catch { /* already gone */ } };
      src.start(ctx.currentTime + 0.01);
      return true;
    },
    reset() { buffer = null; pending = null; },
  };
}
