/**
 * pubScreenSync — keeps one device's player on the pub's shared film clock.
 *
 * Pure: given where the film should be and what the player reports, it says
 * what to do next. `PubScreen` runs it a few times a second.
 */
import { YT } from '@/lib/pub/youtubePlayer';

/** Drift you would not notice from the next stool; correcting it would stutter. */
export const DRIFT_OK_SEC = 0.8;
/** Give a seek time to settle before judging the drift again. */
export const SEEK_SETTLE_MS = 5000;
/** Ask again at most this often if the player has not started. */
const PLAY_RETRY_MS = 1500;
/** Still not started after this long: the browser wants a click first. */
export const BLOCKED_AFTER_MS = 5000;
/** Most a seek is aimed ahead to cover loading time. */
const MAX_SEEK_LEAD_SEC = 4;

export interface SyncMemory {
  lastPlayMs: number;
  /** First unanswered attempt to start, or 0. */
  waitingSinceMs: number;
  lastSeekMs: number;
  /** True until the last seek's landing has been measured. */
  measureSeek: boolean;
  /** How far ahead of the target to seek, learned from past landings. */
  seekLeadSec: number;
}

export function newSyncMemory(): SyncMemory {
  return { lastPlayMs: -Infinity, waitingSinceMs: 0, lastSeekMs: -Infinity, measureSeek: false, seekLeadSec: 0 };
}

export interface SyncInput {
  nowMs: number;
  /** Shared state. */
  playing: boolean;
  targetSec: number;
  /** This device's player. */
  playerState: number;
  positionSec: number;
  durationSec: number;
  live: boolean;
}

export type SyncAction =
  | { kind: 'none' }
  | { kind: 'play' }
  | { kind: 'pause' }
  | { kind: 'seek'; toSec: number }
  | { kind: 'finished' };

const NONE: SyncAction = { kind: 'none' };

/** Decide the next step; `mem` carries timing between calls. */
export function nextSyncAction(input: SyncInput, mem: SyncMemory): SyncAction {
  const { nowMs, playing, targetSec, playerState, positionSec, durationSec, live } = input;
  const seek = (toSec: number): SyncAction => {
    mem.lastSeekMs = nowMs;
    return { kind: 'seek', toSec: Math.max(0, durationSec > 0 ? Math.min(toSec, durationSec) : toSec) };
  };

  if (!playing) {
    mem.waitingSinceMs = 0;
    mem.measureSeek = false;
    if (playerState === YT.PLAYING || playerState === YT.BUFFERING) return { kind: 'pause' };
    // Line the still frame up too. An unstarted player shows its poster.
    if (!live && playerState === YT.PAUSED && Math.abs(targetSec - positionSec) > DRIFT_OK_SEC
      && nowMs - mem.lastSeekMs > SEEK_SETTLE_MS) return seek(targetSec);
    return NONE;
  }

  if (!live && durationSec > 0 && targetSec >= durationSec - 0.25) return { kind: 'finished' };
  // Lead-in: the film is loaded and everyone waits for the same instant.
  if (targetSec < 0) return NONE;

  if (playerState === YT.PLAYING) {
    mem.waitingSinceMs = 0;
    if (live) return NONE;
    const behind = targetSec - positionSec;
    const settled = nowMs - mem.lastSeekMs > SEEK_SETTLE_MS;
    if (mem.measureSeek && settled) {
      mem.measureSeek = false;
      if (Math.abs(behind) < MAX_SEEK_LEAD_SEC) {
        mem.seekLeadSec = Math.min(MAX_SEEK_LEAD_SEC, Math.max(0, mem.seekLeadSec + behind));
      }
    }
    if (Math.abs(behind) > DRIFT_OK_SEC && settled) {
      mem.measureSeek = true;
      return seek(targetSec + mem.seekLeadSec);
    }
    return NONE;
  }

  if (playerState === YT.BUFFERING) { mem.waitingSinceMs = 0; return NONE; }
  if (playerState === YT.ENDED) {
    // "Play" would restart from zero. Wait out the last moments, or go back
    // to where the room is if someone rewound the film.
    return nowMs - mem.lastSeekMs > SEEK_SETTLE_MS && durationSec - targetSec > DRIFT_OK_SEC * 2 ? seek(targetSec) : NONE;
  }
  if (!mem.waitingSinceMs) mem.waitingSinceMs = nowMs;
  if (nowMs - mem.lastPlayMs < PLAY_RETRY_MS) return NONE;
  mem.lastPlayMs = nowMs;
  return { kind: 'play' };
}

/** True once the player has ignored us long enough that it must want a click. */
export function startLooksBlocked(mem: SyncMemory, nowMs: number): boolean {
  return mem.waitingSinceMs > 0 && nowMs - mem.waitingSinceMs > BLOCKED_AFTER_MS;
}
