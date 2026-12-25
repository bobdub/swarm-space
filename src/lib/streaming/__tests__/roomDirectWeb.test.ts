import { beforeEach, describe, expect, it } from 'vitest';
import {
  HEALTH_PROBE_MS, KNOCK_BACKOFF_MS, LATE_FLOOR_MS, MAX_MISSED_PROBES, OPEN_HORIZON_MS, PROBE_TIMEOUT_MS,
  RoomDirectWeb, type RoomDirectWebDeps,
} from '../roomDirectWeb';

let t = 0;
let open = new Set<string>();
let rtt: number | null = null;
let pongAt = 0;
let probes: Array<{ peerId: string; id: string }> = [];
let log: string[] = [];
let web: RoomDirectWeb;

beforeEach(() => {
  t = 1_000_000; open = new Set(); rtt = null; pongAt = 0; probes = []; log = [];
  const deps: RoomDirectWebDeps = {
    now: () => t, clock: () => t,
    isOpen: (p) => open.has(p),
    sendProbe: (peerId, { id }) => { probes.push({ peerId, id }); return true; },
    knock: (p) => { log.push(`knock ${p}`); },
    askWitnesses: (p) => { log.push(`ask ${p}`); return 1; },
    onWitnessed: (p, w) => { log.push(`${w} sees ${p}`); },
    meshPing: () => { if (rtt !== null) pongAt = t; },
    meshRttMs: (_p, since) => (pongAt >= since ? (rtt ?? 1) : null),
    onState: (p, s) => { log.push(`${p} ${s}`); },
    onProven: (p, v) => { log.push(`${p} ${v ? 'proven' : 'lost'}`); },
  };
  web = new RoomDirectWeb(deps);
});

/** Let `ms` pass and answer the newest probe as a link with that round trip would. */
function echo(ms: number) {
  const p = probes[probes.length - 1]!;
  t += ms;
  web.handleEcho(p.peerId, { id: p.id, t1: t - ms / 2, t2: t - ms / 2 });
}
function wait(ms: number) {
  for (const end = t + ms; t < end;) { t += 500; web.tick(); }
}
function calibrated() {
  open.add('C'); web.track('C');
  echo(40); echo(60); echo(50);
}

describe('calibrating a direct link', () => {
  it('becomes direct only after three echoes, with the Secure Q baseline', () => {
    open.add('C'); web.track('C');
    echo(40); echo(60);
    expect(web.stateOf('C')).toBe('wait');
    expect(web.provenPeerIds()).toEqual([]);
    echo(50);
    expect(web.stateOf('C')).toBe('direct');
    expect(web.provenPeerIds()).toEqual(['C']);
    // ℓ_min one way, ℓ_max = RTT + σ with σ at its 40 ms floor.
    expect(web.list()[0]!.metric).toEqual({ lMinMs: 25, lMaxMs: 90, sigmaMs: 40 });
  });

  it('ignores an echo it never asked for', () => {
    open.add('C'); web.track('C');
    for (let i = 0; i < 5; i++) web.handleEcho('C', { id: 'made-up', t1: t, t2: t });
    expect(web.stateOf('C')).toBe('wait');
  });

  it('accepts an older version by the mesh ping, since it never echoes', () => {
    open.add('C'); rtt = 80; web.track('C');
    wait(PROBE_TIMEOUT_MS);
    expect(web.stateOf('C')).toBe('direct');
    wait(60_000);
    expect(web.stateOf('C')).toBe('direct');
    // It is still checked: once the pings stop coming back, the link is lost.
    rtt = null;
    wait(HEALTH_PROBE_MS + (PROBE_TIMEOUT_MS + 500) * (MAX_MISSED_PROBES + 1));
    expect(web.stateOf('C')).toBe('fallback');
    expect(web.provenPeerIds()).toEqual([]);
  });

  it('a pong from before the probe proves nothing: the channel may have stalled since', () => {
    pongAt = t - 1; // answered once, just before the room was joined
    open.add('C'); web.track('C');
    wait((PROBE_TIMEOUT_MS + 500) * MAX_MISSED_PROBES);
    expect(log).not.toContain('C proven');
    expect(web.stateOf('C')).toBe('fallback');
  });

  it('a channel that opens but never carries anything falls back', () => {
    open.add('C'); web.track('C');
    wait((PROBE_TIMEOUT_MS + 500) * MAX_MISSED_PROBES);
    expect(web.stateOf('C')).toBe('fallback');
    expect(web.needsFallback('C')).toBe(true);
  });
});

describe('a pair without a channel', () => {
  it('knocks at once, holds briefly, then falls back and keeps knocking ever more slowly', () => {
    web.track('C');
    expect(log).toEqual(['C wait', 'knock C']);
    expect(web.shouldHold('C')).toBe(true);
    wait(OPEN_HORIZON_MS);
    expect(web.stateOf('C')).toBe('fallback');
    expect(web.shouldHold('C')).toBe(false);
    expect(log.filter((l) => l === 'ask C')).toHaveLength(1);
    const early = KNOCK_BACKOFF_MS.slice(0, 3).reduce((a, b) => a + b, 0);
    wait(early - OPEN_HORIZON_MS);
    expect(log.filter((l) => l === 'knock C')).toHaveLength(4);
    wait(30 * 60_000);
    // Once a minute at most, for as long as they stay in the room.
    expect(log.filter((l) => l === 'knock C').length).toBeLessThanOrEqual(4 + 30);
  });

  it('keeps the fallback until the returning channel has proved itself', () => {
    web.track('C');
    wait(OPEN_HORIZON_MS);
    open.add('C'); web.tick();
    expect(web.stateOf('C')).toBe('wait');
    expect(web.needsFallback('C')).toBe(true);
    echo(40); echo(40); echo(40);
    expect(web.stateOf('C')).toBe('direct');
    expect(web.needsFallback('C')).toBe(false);
  });
});

describe('a link that was direct', () => {
  it('one late echo changes nothing; two take a fresh baseline without losing the link', () => {
    calibrated();
    wait(HEALTH_PROBE_MS); echo(LATE_FLOOR_MS + 100);
    expect(web.stateOf('C')).toBe('direct');
    web.tick(); echo(LATE_FLOOR_MS + 100);
    expect(web.stateOf('C')).toBe('wait');
    expect(web.provenPeerIds()).toEqual(['C']);
    expect(web.needsFallback('C')).toBe(false);
    echo(400); echo(400); echo(400);
    expect(web.stateOf('C')).toBe('direct');
    expect(web.list()[0]!.metric!.lMaxMs).toBe(440);
    expect(log).not.toContain('C lost');
  });

  it('asks for witnesses and knocks the moment it drops, once per drop', () => {
    calibrated(); log = [];
    open.delete('C'); web.tick();
    expect(log).toEqual(['C lost', 'C wait', 'ask C', 'knock C']);
    wait(OPEN_HORIZON_MS);
    expect(web.stateOf('C')).toBe('fallback');
    expect(log.filter((l) => l === 'ask C')).toHaveLength(1);
  });

  it('an open channel that goes silent is noticed, and is already in fallback when reported lost', () => {
    calibrated(); log = [];
    wait(HEALTH_PROBE_MS + (PROBE_TIMEOUT_MS + 500) * MAX_MISSED_PROBES);
    expect(log.indexOf('C fallback')).toBeGreaterThanOrEqual(0);
    expect(log.indexOf('C fallback')).toBeLessThan(log.indexOf('C lost'));
  });
});

describe('witnesses', () => {
  const askId = () => (web as unknown as { links: Map<string, { witness: { id: string } }> }).links.get('C')!.witness.id;
  it('a member who still sees them triggers one fresh knock; only direct ones may carry', () => {
    calibrated(); open.delete('C'); web.tick(); log = [];
    web.handleWitness('C', 'B', askId(), { seen: true, direct: true });
    web.handleWitness('C', 'D', askId(), { seen: true, direct: false });
    expect(log).toEqual(['B sees C', 'knock C', 'D sees C']);
    expect(web.witnessesOf('C')).toEqual(['B']);
  });
  it('a "no", a wrong id and a late answer all count for nothing', () => {
    calibrated(); open.delete('C'); web.tick(); log = [];
    const id = askId();
    web.handleWitness('C', 'B', id, { seen: false, direct: false });
    web.handleWitness('C', 'B', 'other', { seen: true, direct: true });
    t += 10_000;
    web.handleWitness('C', 'B', id, { seen: true, direct: true });
    expect(log).toEqual([]);
  });
});
