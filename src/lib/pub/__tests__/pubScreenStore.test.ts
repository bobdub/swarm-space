import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  __resetPubScreen,
  acceptPeerPubScreen,
  attachPubScreenGossip,
  getPubScreen,
  LEAD_IN_MS,
  parseVideoInput,
  pubScreenMessage,
  replayPubScreen,
  screenPosition,
  seekPubScreen,
  setPubScreenPlaying,
  showOnPubScreen,
  turnOffPubScreen,
  type PubScreenMessage,
} from '@/lib/pub/pubScreenStore';
import { networkNow } from '@/lib/time/networkClock';

const VIDEO = 'aqz-KE-bpKQ';
const message = (over: Partial<PubScreenMessage['state']> = {}, sentAt = networkNow()): PubScreenMessage => ({
  state: { scope: 'global', videoId: VIDEO, playing: true, positionSec: 60, anchorMs: sentAt, rev: 5, id: 'mmmm', byName: 'Ann', ...over },
  sentAt,
});

describe('pub screen: what everyone sees', () => {
  beforeEach(() => __resetPubScreen());

  it('starts a film after a short lead-in, so every player can load it', () => {
    expect(showOnPubScreen(VIDEO, 'Ann')).toBe(true);
    const s = getPubScreen()!;
    expect(s).toMatchObject({ videoId: VIDEO, playing: true, positionSec: 0, rev: 1, byName: 'Ann' });
    expect(screenPosition(s, s.anchorMs - LEAD_IN_MS)).toBeCloseTo(-LEAD_IN_MS / 1000);
    expect(screenPosition(s, s.anchorMs + 30_000)).toBeCloseTo(30);
  });

  it('holds the position while paused and carries on from there', () => {
    acceptPeerPubScreen(message());
    setPubScreenPlaying(false, 'Bo');
    const paused = getPubScreen()!;
    expect(paused.positionSec).toBeCloseTo(60, 0);
    expect(screenPosition(paused, networkNow() + 60_000)).toBe(paused.positionSec);
    setPubScreenPlaying(true, 'Bo');
    expect(screenPosition(getPubScreen()!, getPubScreen()!.anchorMs + 5000)).toBeCloseTo(paused.positionSec + 5);
  });

  it('gives a late arrival the same position as everyone else', () => {
    showOnPubScreen(VIDEO, 'Ann', 90);
    const here = getPubScreen()!;
    const wire = JSON.parse(JSON.stringify(pubScreenMessage('global')));
    __resetPubScreen();
    expect(acceptPeerPubScreen(wire)).toBe(true);
    const later = here.anchorMs + 10 * 60_000;
    expect(screenPosition(getPubScreen()!, later)).toBeCloseTo(screenPosition(here, later));
  });

  it('undoes a sender whose clock is minutes out', () => {
    const wrongNow = networkNow() - 4 * 60_000;
    acceptPeerPubScreen(message({ anchorMs: wrongNow - 10_000 }, wrongNow));
    expect(screenPosition(getPubScreen()!)).toBeCloseTo(70, 0);
  });

  it('settles two changes made at once the same way in either order', () => {
    const a = message({ id: 'aaaa', positionSec: 1 });
    const b = message({ id: 'bbbb', positionSec: 2 });
    acceptPeerPubScreen(a); acceptPeerPubScreen(b);
    const first = getPubScreen()!.id;
    __resetPubScreen();
    acceptPeerPubScreen(b); acceptPeerPubScreen(a);
    expect(getPubScreen()!.id).toBe(first);
  });

  it('passes a new change on once, and never repeats an old one', () => {
    const sent = vi.fn();
    attachPubScreenGossip(sent);
    const m = message();
    expect(acceptPeerPubScreen(m)).toBe(true);
    expect(acceptPeerPubScreen(m)).toBe(false);
    expect(acceptPeerPubScreen(message({ rev: 4 }))).toBe(false);
    expect(sent).toHaveBeenCalledTimes(1);
  });

  it('refuses anything that is not a plain YouTube id or a sane state', () => {
    for (const bad of [
      { videoId: 'x"><script>' }, { videoId: 'short' }, { positionSec: -1 }, { positionSec: Infinity },
      { rev: 0 }, { rev: Number.MAX_SAFE_INTEGER }, { anchorMs: NaN }, { scope: '' }, { id: '' },
    ]) expect(acceptPeerPubScreen(message(bad as never))).toBe(false);
    expect(acceptPeerPubScreen(null)).toBe(false);
    expect(acceptPeerPubScreen({ state: null })).toBe(false);
    expect(getPubScreen()).toBeNull();
  });

  it("keeps another Brain's pub apart from this one", () => {
    acceptPeerPubScreen(message({ scope: 'project-x' }));
    expect(getPubScreen()).toBeNull();
    expect(getPubScreen('project-x')?.videoId).toBe(VIDEO);
  });

  it('turns off, rewinds and replays for the room', () => {
    acceptPeerPubScreen(message());
    seekPubScreen(-5, 'Bo');
    expect(getPubScreen()!.positionSec).toBe(0);
    replayPubScreen('Bo');
    expect(getPubScreen()!.rev).toBe(7);
    turnOffPubScreen('Bo');
    expect(getPubScreen()).toMatchObject({ videoId: null, playing: false, rev: 8 });
  });
});

describe('pub screen: pasted links', () => {
  it.each([
    [`https://www.youtube.com/watch?v=${VIDEO}`, 0],
    [`youtube.com/watch?v=${VIDEO}&t=1m30s`, 90],
    [`https://youtu.be/${VIDEO}?t=42`, 42],
    [`https://m.youtube.com/shorts/${VIDEO}`, 0],
    [`www.youtube.com/live/${VIDEO}?start=1h2m3s`, 3723],
    [`  ${VIDEO} `, 0],
  ])('reads %s', (input, startSec) => {
    expect(parseVideoInput(input)).toEqual({ videoId: VIDEO, startSec });
  });
  it.each(['', 'hello', 'https://vimeo.com/123456', 'https://youtube.com/@someone', 'https://evil.example/watch?v=aqz-KE-bpKQ'])('refuses "%s"', (input) => {
    expect(parseVideoInput(input)).toBeNull();
  });
});
