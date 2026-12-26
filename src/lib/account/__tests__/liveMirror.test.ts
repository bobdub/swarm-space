import { beforeEach, describe, expect, it } from 'vitest';
import { FOLLOW_MS, LiveMirror, sharedPage, type LivePose } from '../liveMirror';

let clock = 0;
/** Devices on one mesh, delivering at once, or in turn when given a queue. */
function world(proofs: Record<string, string>, queue?: (() => void)[]) {
  const heard = new Map<string, (peerId: string, payload: unknown) => void>();
  const sent: [string, string, Record<string, unknown>][] = [];
  const device = (id: string, browser = id) => {
    const live = new LiveMirror(browser, () => clock);
    const pages: string[] = [];
    live.onPage((page) => pages.push(page));
    const stop = live.start({
      send: async (_c, to, payload) => { const copy = JSON.parse(JSON.stringify(payload)); sent.push([id, to, copy]);
        const deliver = () => heard.get(to)?.(id, copy);
        if (queue) queue.push(deliver); else deliver();
        return true; },
      onMessage: (_c, handler) => { heard.set(id, handler); return () => heard.delete(id); },
      getConnectedPeerIds: () => Object.keys(proofs).filter((p) => p !== id && heard.has(p)),
      provenUserId: (p) => proofs[p],
    }, () => proofs[id]);
    return { live, pages, stop };
  };
  return { device, sent };
}
const pose = (x: number): LivePose => ({ room: 'lobby', local: [x, 0, 0], yaw: 1, pitch: 0, view: 'third', move: [1, 0] });

beforeEach(() => { clock = 0; localStorage.clear(); });

describe('live mirror', () => {
  it('the device touched last leads, page and pose, and nobody else hears it', () => {
    const { device, sent } = world({ a: 'bob', b: 'bob', c: 'kim' });
    const [a, b, c] = [device('a'), device('b'), device('c')];
    b.live.setOn(true); a.live.setOn(true);
    a.live.touched();
    a.live.wentTo('/explore');
    a.live.sendPose(pose(1));
    expect(b.pages).toEqual(['/explore']);
    expect(b.live.following('lobby')?.local).toEqual([1, 0, 0]);
    // Following is not leading: what it does because of the other is not said back.
    b.live.wentTo('/explore');
    expect(a.pages).toEqual([]);
    b.live.touched();
    expect(b.live.following('lobby')).toBeNull();
    b.live.wentTo('/settings?tab=security');
    expect(a.pages).toEqual(['/settings?tab=security']);
    a.live.sendPose(pose(2));
    expect(b.live.following('lobby')).toBeNull();
    expect(c.pages).toEqual([]);
    expect(sent.filter(([, to]) => to === 'c')).toEqual([]);
    expect([a.live.isMine('b'), a.live.isMine('c')]).toEqual([true, false]);
  });

  it('leads again at the first touch after the other was only touched', () => {
    const { device } = world({ a: 'bob', b: 'bob' });
    const [a, b] = [device('a'), device('b')];
    a.live.setOn(true);
    a.live.touched();
    b.live.touched();
    a.live.touched();
    a.live.wentTo('/explore');
    expect(b.pages).toEqual(['/explore']);
  });

  it('refuses another account, and leaves tabs of one browser alone', () => {
    const { device } = world({ a: 'bob', a2: 'bob', c: 'kim' });
    const [a, tab] = [device('a'), device('a2', 'a')];
    a.live.setOn(true);
    a.live.touched();
    a.live.wentTo('/explore');
    expect(tab.pages).toEqual([]);
    tab.live.receive('c', { kind: 'page', page: '/wallet', from: 'c', turn: { n: 99, by: 'c' } });
    expect(tab.pages).toEqual([]);
  });

  it('a device that starts again learns the turn, and leads once it is touched', () => {
    const { device } = world({ a: 'bob', b: 'bob' });
    const a = device('a');
    const old = device('b');
    a.live.setOn(true);
    for (let i = 0; i < 5; i++) { old.live.touched(); old.live.sendPose(pose(i)); a.live.touched(); a.live.sendPose(pose(i)); }
    old.stop();
    const b = device('b');
    b.live.touched();
    b.live.wentTo('/explore');
    b.live.touched();
    b.live.wentTo('/wallet');
    expect(a.pages.slice(-1)).toEqual(['/wallet']);
  });

  it('comes in where the other already stands, though that one does not lead', () => {
    const { device } = world({ a: 'bob', b: 'bob' });
    const [a, b] = [device('a'), device('b')];
    a.live.setOn(true);
    a.live.enter('lobby', () => pose(7));
    b.live.touched();
    b.live.enter('lobby', () => pose(0));
    expect(b.live.following('lobby')?.local).toEqual([7, 0, 0]);
    expect(b.live.following('elsewhere')).toBeNull();
    clock += FOLLOW_MS;
    expect(b.live.following('lobby')).toBeNull();
    expect(a.live.following('lobby')).toBeNull();
  });

  it('a device that comes later opens the page the leader is on, unless it was itself used since', () => {
    const { device } = world({ a: 'bob', b: 'bob', c: 'bob' });
    const a = device('a');
    a.live.wentTo('/brain');
    a.live.touched();
    const b = device('b');
    expect([a.pages, b.pages]).toEqual([[], ['/brain']]);
    clock = 60_000;
    // Used before the others heard of it, though they are many turns further.
    const c = device('c');
    c.live.setOn(false);
    c.live.wentTo('/explore');
    c.live.touched();
    clock += 1_000;
    c.live.setOn(true);
    // Told twice is fine: a device already on that page stays put.
    expect([a.pages.slice(-1), b.pages.slice(-1), c.pages]).toEqual([['/explore'], ['/explore'], ['/brain']]);
  });

  it('a newcomer used last is followed by all of them, also when messages take their time', () => {
    const queue: (() => void)[] = [];
    const run = () => { while (queue.length) queue.shift()!(); };
    const { device } = world({ a: 'bob', b: 'bob', c: 'bob' }, queue);
    const [a, b] = [device('a'), device('b')];
    a.live.setOn(true);
    run();
    for (const d of [a, b, a]) { d.live.touched(); run(); }
    for (const d of [a, b]) { d.live.wentTo('/brain'); run(); }
    clock = 60_000;
    const c = device('c');
    c.live.wentTo('/explore');
    c.live.touched();
    clock += 1_000;
    // Its greeting before it was used never arrived.
    queue.length = 0;
    c.live.setOn(true);
    run();
    expect([a.pages.slice(-1), b.pages.slice(-1), c.pages]).toEqual([['/explore'], ['/explore'], []]);
  });

  it('turned off, it neither says nor hears', () => {
    const { device } = world({ a: 'bob', b: 'bob' });
    const [a, b] = [device('a'), device('b')];
    a.live.setOn(true);
    a.live.setOn(false);
    a.live.touched();
    a.live.wentTo('/explore');
    expect(b.pages).toEqual([]);
    expect(a.live.isMine('b')).toBe(false);
  });

  it('keeps invites, codes, calls and half-written sites on their own device', () => {
    expect(['/', '/brain', '/u/kim', '/settings?tab=keys&token=x'].map(sharedPage)).toEqual(['/', '/brain', '/u/kim', '/settings?tab=keys']);
    for (const page of ['/auth', '/recover?id=1', '/brain/join?p=1', '/hotbox/p', '/connect', '/meetings/x', '/roleplay', '/sites/edit/a', '//evil.example', 'https://evil.example']) {
      expect(sharedPage(page)).toBeNull();
    }
  });
});
