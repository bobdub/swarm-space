import { describe, expect, it } from 'vitest';
import { BLOCKED_AFTER_MS, newSyncMemory, nextSyncAction, SEEK_SETTLE_MS, startLooksBlocked, type SyncInput } from '@/lib/pub/pubScreenSync';
import { YT } from '@/lib/pub/youtubePlayer';

const at = (over: Partial<SyncInput>): SyncInput => ({
  nowMs: 100_000, playing: true, targetSec: 30, playerState: YT.PLAYING, positionSec: 30, durationSec: 600, live: false, ...over,
});

describe('keeping a player on the pub clock', () => {
  it('leaves a player alone when it is close enough', () => {
    expect(nextSyncAction(at({ positionSec: 29.5 }), newSyncMemory())).toEqual({ kind: 'none' });
  });

  it('seeks when it has drifted, then lets the seek settle', () => {
    const mem = newSyncMemory();
    expect(nextSyncAction(at({ positionSec: 10 }), mem)).toEqual({ kind: 'seek', toSec: 30 });
    expect(nextSyncAction(at({ nowMs: 101_000, positionSec: 10 }), mem)).toEqual({ kind: 'none' });
  });

  it('learns how late its seeks land and aims ahead by that much', () => {
    const mem = newSyncMemory();
    nextSyncAction(at({ positionSec: 10 }), mem);
    const action = nextSyncAction(at({ nowMs: 100_000 + SEEK_SETTLE_MS + 1, targetSec: 40, positionSec: 38.5 }), mem);
    expect(action).toEqual({ kind: 'seek', toSec: 41.5 });
  });

  it('waits through the lead-in, then starts', () => {
    const mem = newSyncMemory();
    expect(nextSyncAction(at({ targetSec: -1, playerState: YT.CUED }), mem)).toEqual({ kind: 'none' });
    expect(nextSyncAction(at({ targetSec: 0, playerState: YT.CUED }), mem)).toEqual({ kind: 'play' });
  });

  it('says so when the browser will not start without a click', () => {
    const mem = newSyncMemory();
    nextSyncAction(at({ playerState: YT.UNSTARTED }), mem);
    expect(startLooksBlocked(mem, 100_000 + BLOCKED_AFTER_MS - 1)).toBe(false);
    expect(startLooksBlocked(mem, 100_000 + BLOCKED_AFTER_MS + 1)).toBe(true);
    nextSyncAction(at({ playerState: YT.PLAYING }), mem);
    expect(startLooksBlocked(mem, 200_000)).toBe(false);
  });

  it('pauses with the room and lines up the still frame', () => {
    expect(nextSyncAction(at({ playing: false }), newSyncMemory())).toEqual({ kind: 'pause' });
    expect(nextSyncAction(at({ playing: false, playerState: YT.PAUSED, positionSec: 25 }), newSyncMemory())).toEqual({ kind: 'seek', toSec: 30 });
  });

  it('finishes at the end instead of starting over', () => {
    expect(nextSyncAction(at({ targetSec: 700 }), newSyncMemory())).toEqual({ kind: 'finished' });
    expect(nextSyncAction(at({ targetSec: 599, playerState: YT.ENDED, positionSec: 600 }), newSyncMemory())).toEqual({ kind: 'none' });
    expect(nextSyncAction(at({ targetSec: 100, playerState: YT.ENDED, positionSec: 600 }), newSyncMemory())).toEqual({ kind: 'seek', toSec: 100 });
  });

  it('never seeks a live stream', () => {
    expect(nextSyncAction(at({ live: true, positionSec: 9999 }), newSyncMemory())).toEqual({ kind: 'none' });
  });
});
