import { afterEach, describe, expect, it, vi } from 'vitest';
import { settle } from '@/test/settle';
import {
  DM_CHANNEL,
  DirectMessenger,
  conversationIdFor,
  type DirectMessageMesh,
  type DirectMessageRecord,
  type DirectMessageStore,
  type QStatus,
} from '../directMessages';

function memoryStore(): DirectMessageStore {
  const rows = new Map<string, DirectMessageRecord>();
  const pins = new Map<string, Awaited<ReturnType<DirectMessageStore['getPin']>>>();
  return {
    async getPin(u) { return pins.get(u); },
    async putPin(ns) { pins.set(ns.userId, ns); },
    async put(r) { rows.set(r.id, { ...r }); },
    async get(id) { const r = rows.get(id); return r ? { ...r } : undefined; },
    async byConversation(c) { return [...rows.values()].filter((r) => r.conversationId === c).map((r) => ({ ...r })); },
    async all() { return [...rows.values()].map((r) => ({ ...r })); },
  };
}

/** Two linked meshes; `delay(payload)` holds a payload in flight, `tap` may rewrite it. */
function delayedLink(opts: { delay?: (p: Record<string, unknown>) => number; tap?: (p: Record<string, unknown>) => unknown } = {}) {
  const handlers = new Map<string, (peerId: string, payload: unknown) => void>();
  const wire: Array<{ from: string; payload: Record<string, unknown> }> = [];
  const make = (self: string, other: string): DirectMessageMesh => ({
    getPeerId: () => self,
    getConnectedPeerIds: () => [other],
    async send(channel, peerId, payload) {
      if (channel !== DM_CHANNEL || peerId !== other) return false;
      const p = JSON.parse(JSON.stringify(payload)) as Record<string, unknown>;
      wire.push({ from: self, payload: p });
      const out = opts.tap ? opts.tap(p) : p;
      const ms = opts.delay?.(p) ?? 0;
      const deliver = () => handlers.get(other)?.(self, out);
      if (ms > 0) setTimeout(deliver, ms);
      else queueMicrotask(deliver);
      return true;
    },
    onMessage(channel, handler) {
      if (channel === DM_CHANNEL) handlers.set(self, handler);
      return () => handlers.delete(self);
    },
  });
  return { a: make('peer-a', 'peer-b'), b: make('peer-b', 'peer-a'), wire };
}

const running: DirectMessenger[] = [];
afterEach(() => {
  for (const m of running.splice(0)) m.stop();
});

function pair(
  link: ReturnType<typeof delayedLink>,
  bobAuto = true,
  bobLocked: () => boolean = () => false,
  clocks: { alice?: () => number; bob?: () => number } = {},
) {
  const storeA = memoryStore();
  const storeB = memoryStore();
  const alice = new DirectMessenger(link.a, storeA, { userId: 'alice', displayName: 'Alice', autoAcceptEntanglement: () => false, epochNow: clocks.alice });
  const bob = new DirectMessenger(link.b, storeB, { userId: 'bob', displayName: 'Bob', autoAcceptEntanglement: () => bobAuto, probeWeight: () => 'hollow-coin', isLocked: bobLocked, epochNow: clocks.bob });
  alice.start();
  bob.start();
  running.push(alice, bob);
  return { alice, bob, storeA, storeB };
}

const until = (check: () => boolean) => vi.waitFor(() => expect(check()).toBe(true), { interval: 5 });

const cid = conversationIdFor('alice', 'bob');

describe('entangled channel (Q Encryption over Base Encryption)', () => {
  it('auto-accepts, runs the 3 loops and locks both sides', async () => {
    const link = delayedLink();
    const { alice, bob } = pair(link);
    const phases: QStatus[] = [];
    bob.subscribe((e) => { if (e.type === 'q') phases.push(e.status); });
    await alice.connect('peer-b');
    await settle();
    expect(await alice.requestEntanglement('peer-b')).toBe(true);
    await until(() => alice.getQStatus('peer-b').phase === 'entangled' && bob.getQStatus('peer-a').phase === 'entangled');

    expect(phases.map((p) => p.loop).filter(Boolean)).toEqual(expect.arrayContaining([1, 2, 3]));
    const a = alice.getQStatus('peer-b').metric!;
    expect(a).toEqual(bob.getQStatus('peer-a').metric);
    expect(a.lMaxMs).toBeGreaterThan(a.lMinMs);

    // Probes carry padding of the chosen weight, never wallet data; controls are sealed.
    const ctl = link.wire.filter((w) => w.payload.kind === 'qctl');
    expect(ctl.length).toBeGreaterThanOrEqual(2 + 2 * 3 * 2 + 3);
    expect(JSON.stringify(ctl)).not.toContain('probe');

    await alice.send('peer-b', 'through the shell');
    await until(() => link.wire.some((w) => w.payload.kind === 'ack' && w.from === 'peer-b'));
    const lines = (await bob.history(cid)).map((r) => r.text);
    expect(lines).toEqual(['through the shell']);
    // The line crossed only as a Q envelope; no plain Base 'msg' and no plaintext on the wire.
    const sentByAlice = link.wire.filter((w) => w.from === 'peer-a').map((w) => w.payload.kind);
    expect(sentByAlice).toContain('qmsg');
    expect(sentByAlice).not.toContain('msg');
    expect(JSON.stringify(link.wire)).not.toContain('through the shell');
    expect(bob.getQStatus('peer-a').counts!.accept + bob.getQStatus('peer-a').counts!.wait).toBe(1);
  });

  it('waits for a manual accept when auto-accept is off, and decline keeps Base', async () => {
    const link = delayedLink();
    const { alice, bob } = pair(link, false);
    await alice.connect('peer-b');
    await settle();
    await alice.requestEntanglement('peer-b');
    await until(() => bob.getQStatus('peer-a').phase === 'incoming');
    await settle(50);
    expect(alice.getQStatus('peer-b').phase).toBe('requested');

    await bob.declineEntanglement('peer-a');
    await until(() => alice.getQStatus('peer-b').phase === 'base');
    expect(alice.getQStatus('peer-b').reason).toMatch(/declined/);
    expect(bob.getQStatus('peer-a').phase).toBe('base');

    await alice.requestEntanglement('peer-b');
    await until(() => bob.getQStatus('peer-a').phase === 'incoming');
    expect(await bob.acceptEntanglement('peer-a')).toBe(true);
    await until(() => alice.getQStatus('peer-b').phase === 'entangled' && bob.getQStatus('peer-a').phase === 'entangled');
  });

  it('un-entangle severs both sides and the channel continues on Base', async () => {
    const link = delayedLink();
    const { alice, bob } = pair(link);
    await alice.connect('peer-b');
    await settle();
    await alice.requestEntanglement('peer-b');
    await until(() => alice.getQStatus('peer-b').phase === 'entangled' && bob.getQStatus('peer-a').phase === 'entangled');

    await bob.unentangle('peer-a');
    await until(() => alice.getQStatus('peer-b').phase === 'base');
    expect(alice.getQStatus('peer-b').reason).toMatch(/un-entangled/i);

    link.wire.length = 0;
    await alice.send('peer-b', 'back on base');
    await until(() => link.wire.some((w) => w.payload.kind === 'ack'));
    expect(link.wire.find((w) => w.from === 'peer-a')?.payload.kind).toBe('msg');
    expect((await bob.history(cid)).map((r) => r.text)).toEqual(['back on base']);
  });

  it('discards a packet past the horizon without collapsing the shell', async () => {
    let slow = false;
    const link = delayedLink({ delay: (p) => (slow && p.kind === 'qmsg' ? 1_000 : 0) });
    const { alice, bob, storeA } = pair(link);
    await alice.connect('peer-b');
    await settle();
    await alice.requestEntanglement('peer-b');
    await until(() => alice.getQStatus('peer-b').phase === 'entangled' && bob.getQStatus('peer-a').phase === 'entangled');
    const horizon = bob.getQStatus('peer-a').horizonMs!;
    expect(horizon).toBeLessThan(1_000);

    slow = true;
    const late = await alice.send('peer-b', 'too late');
    await until(() => bob.getQStatus('peer-a').counts!.discard === 1);
    expect(await bob.history(cid)).toEqual([]);
    expect(bob.getQStatus('peer-a').phase).toBe('entangled');
    expect(bob.getQStatus('peer-a').horizonMs).toBe(horizon); // no metric poisoning
    expect((await storeA.get(late!.id))?.status).toBe('sent'); // unacknowledged

    // A bounded re-handshake follows on its own, and the sender re-sends it on time.
    slow = false;
    await until(() => link.wire.some((w) => w.payload.kind === 'ack'));
    await settle();
    expect((await bob.history(cid)).map((r) => r.text)).toEqual(['too late']);
    expect(bob.getQStatus('peer-a').phase).toBe('entangled');
  });

  it('a forged envelope never reaches Base and never touches the metric', async () => {
    let forge = false;
    const link = delayedLink({
      tap: (p) => (forge && p.kind === 'qmsg'
        ? { ...p, env: { ...(p.env as object), ct: btoa('x'.repeat(64)) } }
        : p),
    });
    const { alice, bob } = pair(link);
    await alice.connect('peer-b');
    await settle();
    await alice.requestEntanglement('peer-b');
    await until(() => alice.getQStatus('peer-b').phase === 'entangled' && bob.getQStatus('peer-a').phase === 'entangled');

    forge = true;
    await alice.send('peer-b', 'forged');
    await settle(60);
    expect(await bob.history(cid)).toEqual([]);
    expect(bob.getQStatus('peer-a').counts).toEqual({ accept: 0, wait: 0, discard: 0 });
  });

  it('a renewed session drops the shell back to Base', async () => {
    const link = delayedLink();
    const { alice, bob } = pair(link);
    await alice.connect('peer-b');
    await settle();
    await alice.requestEntanglement('peer-b');
    await until(() => bob.getQStatus('peer-a').phase === 'entangled');

    // Alice reloads: a new key pair on the same link.
    alice.stop();
    const alice2 = new DirectMessenger(link.a, memoryStore(), { userId: 'alice', displayName: 'Alice' });
    alice2.start();
    running.push(alice2);
    await alice2.connect('peer-b');
    await until(() => bob.getQStatus('peer-a').phase === 'base');
    expect(bob.getQStatus('peer-a').reason).toMatch(/renewed/);
  });

  it('a line held in the wait band is not delivered if the wallet locks meanwhile', async () => {
    // Transit is simulated on Bob's epoch clock, so the test does not depend on machine load.
    // Once entangled the epoch stands still, so a line takes exactly `extra`.
    let extra = 0;
    let stopped: number | null = null;
    let locked = false;
    let armed = false;
    const link = delayedLink();
    const { alice, bob, storeA } = pair(link, true, () => locked, { alice: () => stopped ?? Date.now(), bob: () => (stopped ?? Date.now()) + extra });
    await alice.connect('peer-b');
    await settle();
    await alice.requestEntanglement('peer-b');
    await until(() => alice.getQStatus('peer-b').phase === 'entangled' && bob.getQStatus('peer-a').phase === 'entangled');
    stopped = Date.now();
    const { lMinMs, lMaxMs } = bob.getQStatus('peer-a').metric!;
    // Mid-window leaves room for scheduling noise on either side.
    const mid = Math.round((lMinMs + lMaxMs) / 2);

    // Build up tension with jittery arrivals inside the window.
    for (let i = 0; i < 6; i++) {
      extra = i % 2 ? 0 : mid;
      await alice.send('peer-b', `noise ${i}`);
      await settle(lMaxMs + 20);
    }
    const before = (await bob.history(cid)).length;
    expect(before).toBe(6);

    bob.subscribe((e) => {
      if (armed && e.type === 'q' && e.status.counts && e.status.counts.wait > 0) locked = true;
    });
    const waitsBefore = bob.getQStatus('peer-a').counts!.wait;
    armed = true;
    extra = mid;
    const held = await alice.send('peer-b', 'held while locking');
    await until(() => bob.getQStatus('peer-a').counts!.wait > waitsBefore);
    await settle(lMaxMs + 30);
    expect((await bob.history(cid)).map((r) => r.text)).not.toContain('held while locking');
    expect((await storeA.get(held!.id))?.status).toBe('sent');

    // Unlocking greets the sender, which re-sends it.
    locked = false;
    armed = false;
    extra = 0;
    await bob.resume();
    await until(() => link.wire.some((w) => w.from === 'peer-b' && w.payload.kind === 'ack' && JSON.stringify(w.payload).includes(held!.id)));
    expect((await bob.history(cid)).map((r) => r.text)).toContain('held while locking');
  });

  it('a peer that un-entangled out of earshot tells us to drop our shell', async () => {
    const link = delayedLink();
    const { alice, bob } = pair(link);
    await alice.connect('peer-b');
    await settle();
    await alice.requestEntanglement('peer-b');
    await until(() => alice.getQStatus('peer-b').phase === 'entangled' && bob.getQStatus('peer-a').phase === 'entangled');

    // Alice un-entangles but the sever never reaches Bob.
    const realSend = link.a.send.bind(link.a);
    link.a.send = async () => false;
    await alice.unentangle('peer-b');
    link.a.send = realSend;
    expect(bob.getQStatus('peer-a').phase).toBe('entangled');

    await bob.send('peer-a', 'still wrapped');
    await until(() => bob.getQStatus('peer-a').phase === 'base');
    await until(() => link.wire.some((w) => w.from === 'peer-a' && w.payload.kind === 'ack'));
    expect((await alice.history(cid)).map((r) => r.text)).toEqual(['still wrapped']);
  });

  it('times the shell on the shared epoch clock, not the device clock', async () => {
    // Bob's device clock is 7 s fast, but both read the same network epoch.
    const realNow = Date.now;
    const epoch = () => realNow();
    const link = delayedLink();
    const { alice, bob } = pair(link, true, () => false, { alice: epoch, bob: epoch });
    const spy = vi.spyOn(Date, 'now');
    try {
      await alice.connect('peer-b');
      await settle();
      await alice.requestEntanglement('peer-b');
      await until(() => alice.getQStatus('peer-b').phase === 'entangled' && bob.getQStatus('peer-a').phase === 'entangled');
      spy.mockImplementation(() => realNow() + 7_000);
      await alice.send('peer-b', 'same clock');
      await until(() => link.wire.some((w) => w.payload.kind === 'ack' && w.from === 'peer-b'));
      const env = link.wire.find((w) => w.payload.kind === 'qmsg')!.payload.env as { sentAt: number };
      expect(Math.abs(env.sentAt - realNow())).toBeLessThan(5_000);
      const s = bob.getQStatus('peer-a');
      expect(s.counts!.discard).toBe(0);
      expect(Math.abs(s.lastTransitMs!)).toBeLessThan(s.horizonMs!);
    } finally {
      spy.mockRestore();
    }
  });

  it('stays on Base while the shared clocks are still settling', async () => {
    const link = delayedLink();
    const { alice, bob } = pair(link, true, () => false, { alice: () => Date.now(), bob: () => Date.now() + 200 });
    await alice.connect('peer-b');
    await settle();
    await alice.requestEntanglement('peer-b');
    await until(() => alice.getQStatus('peer-b').phase === 'base' && bob.getQStatus('peer-a').phase === 'base');
    expect(alice.getQStatus('peer-b').reason).toMatch(/clocks are still settling/);
    expect(bob.getQStatus('peer-a').reason).toMatch(/clocks are still settling/);
  });
});
