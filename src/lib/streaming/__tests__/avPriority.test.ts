import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const tracks = [{ kind: 'audio', contentHint: '' }, { kind: 'video', contentHint: '' }];
vi.mock('@/lib/webrtc/manager', () => ({ getExistingWebRTCManager: () => ({ getLocalStream: () => ({ getTracks: () => tracks }) }) }));

import { setBuilderRenderMode } from '@/lib/brain/builderRenderModeStore';
import { registerCallActivityProbe, shouldYieldReplication, shouldYieldTorrents } from '@/lib/p2p/callActivity';
import { claimAvPriority, markWorldOpen, startAvPriority, syncAvPriority } from '../avPriority';

const hints = () => tracks.map((t) => t.contentHint);

describe('A/V priority', () => {
  let calling = false;
  let stop: () => void;
  beforeEach(() => {
    calling = false;
    registerCallActivityProbe(() => calling);
    setBuilderRenderMode('game');
    stop = startAvPriority();
  });
  afterEach(() => { stop(); registerCallActivityProbe(null); });

  it('follows the pick and the call', () => {
    expect(hints()).toEqual(['', '']);
    setBuilderRenderMode('light');
    expect(hints()).toEqual(['speech', 'motion']);
    setBuilderRenderMode('game');
    expect(hints()).toEqual(['', '']);
    calling = true;
    syncAvPriority();
    expect(hints()).toEqual(['speech', 'motion']);
  });

  it('stays while a live post holds it, and a second release does nothing', () => {
    const a = claimAvPriority();
    const b = claimAvPriority();
    a(); a();
    expect(hints()).toEqual(['speech', 'motion']);
    b();
    expect(hints()).toEqual(['', '']);
  });

  it('slows other traffic by pick', () => {
    const state = () => [shouldYieldTorrents(), shouldYieldReplication()];
    expect(state()).toEqual([false, false]);
    calling = true;
    expect(state()).toEqual([true, false]); // Game: as before
    setBuilderRenderMode('base');
    expect(state()).toEqual([true, true]);
    calling = false;
    expect(state()).toEqual([false, false]);
    setBuilderRenderMode('light');
    expect(state()).toEqual([false, false]); // reading the feed, no world, no call
    const close = markWorldOpen();
    const closeSecond = markWorldOpen();
    closeSecond(); closeSecond();
    expect(state()).toEqual([true, true]); // the first world is still open
    close();
    expect(state()).toEqual([false, false]);
  });
});
