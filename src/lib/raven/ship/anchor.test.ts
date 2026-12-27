import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BODY_SHELL_RADIUS, EARTH_RADIUS, FOOT_CUSHION, earthLocalToWorld, getEarthPose, setEarthPoseTime, type Vec3 } from '@/lib/brain/earth';
import { BODY_LIFT_M, registerFooting } from '@/lib/brain/footing';
import type { Body } from '@/lib/brain/uqrcPhysics';
import { ANCHOR_NAMES_MAX, CREWLESS_S, STORE_KEY, ShipAnchor, decodeAnchor, lastOnline, stampOnline } from './anchor';
import { getRavenBerth, shipToEarth } from './berth';
import { RavenFlight } from './flight';
import { ropeFooting, shipFooting } from './shipDeck';
import { ANCHOR_BUTTON, HOME_BUTTON, STATIONS, roomAt } from './shipLayout';

const berth = getRavenBerth()!;
const DT = 1 / 60;
const MIN = 60_000;
const offs: (() => void)[] = [];

/** One player's device. `linked` are the mesh peers it knows to be online anywhere in SWARM. */
class Device {
  bodies = new Map<string, Body>();
  linked = new Set<string>();
  raven: RavenFlight;
  constructor(public me: string, public now = 1000) {
    this.raven = new RavenFlight(berth, () => me, () => me, (id) => this.linked.has(id));
    offs.push(registerFooting(shipFooting(this.raven), true), registerFooting(ropeFooting(this.raven), true));
  }
  getBodies = () => [...this.bodies.values()];
  getBody = (id: string) => this.bodies.get(id);
  put(id: string, x: number, z: number, y = 0) {
    const { pose } = this.raven.now();
    let local = shipToEarth(pose, x, pose.origin ? y + BODY_LIFT_M : y, z);
    if (!pose.origin) {
      const r = Math.hypot(...local);
      local = local.map((v) => (v * (r + BODY_SHELL_RADIUS - EARTH_RADIUS + FOOT_CUSHION)) / r) as Vec3;
    }
    this.bodies.set(id, {
      id, kind: id === this.me ? 'self' : 'avatar', pos: earthLocalToWorld(local, getEarthPose()), vel: [0, 0, 0], mass: 1, trust: 1,
      local, meta: { attachedTo: 'earth-surface' },
    } as Body);
  }
  /** Coarser steps for the long waits. */
  run(seconds: number, dt = DT, each?: () => void) {
    for (let i = 0; i < Math.round(seconds / dt); i++) {
      this.now += dt;
      each?.();
      this.raven.tick(this, dt, this.now);
    }
  }
  /** Hear what `other` says, as presence brings it, and see them where they are. */
  hear(other: Device) {
    const at = this.raven.hear(JSON.parse(JSON.stringify(other.raven.presence() ?? null)), this.now, other.me);
    if (at) {
      if (!this.bodies.has(`peer-${other.me}`)) this.put(`peer-${other.me}`, 0, 0);
      this.bodies.get(`peer-${other.me}`)!.pos = [...at];
    }
  }
}

/** Ann, out in space, on her feet by the back door with nobody at the controls. */
function inSpace() {
  const d = new Device('ann');
  d.put('ann', 0, -14.5);
  d.run(DT);
  d.raven.takeControls(d.now);
  d.raven.setInput({ ahead: 0, turn: 0, lift: 1 });
  for (let i = 0; i < 60 && !d.raven.inSpace(); i++) d.run(1);
  expect(d.raven.inSpace()).toBe(true);
  d.raven.leaveControls(d.now);
  d.run(8);
  d.put('ann', 0, 12.8);
  d.run(DT);
  return d;
}
/** Bob, in the village, who has heard of her from Ann. */
function onlooker(ann: Device) {
  const bob = new Device('bob', ann.now);
  bob.hear(ann);
  bob.run(DT);
  expect(bob.raven.voyage()).toBe(ann.raven.voyage());
  return bob;
}
/** The page is closed, or she leaves SWARM: nobody sees or hears her any more. */
const gone = (d: Device, who: string) => { d.bodies.delete(`peer-${who}`); d.bodies.delete(who); };
/** Written down by the device as it goes on; a reload `ms` later, on the same clock. */
function reload(d: Device, ms: number) {
  (d.raven as unknown as { savedAt: number }).savedAt = 0;
  d.run(DT);
  vi.setSystemTime(Date.now() + ms);
  const again = new Device(d.me, d.now + ms / 1000);
  return () => { again.put(d.me, 40, 0, -2); again.raven.recall(again.now); again.run(1); return again; };
}

beforeEach(() => { localStorage.clear(); setEarthPoseTime(1000); vi.useFakeTimers({ toFake: ['Date'] }); });
afterEach(() => { vi.useRealTimers(); while (offs.length) offs.pop()!(); });

describe('without an anchor', () => {
  it('goes home once she has been empty for five minutes, and not before', () => {
    const ann = inSpace();
    const bob = onlooker(ann);
    gone(bob, 'ann');
    bob.linked.add('ann'); // online, but never dropped the anchor
    bob.run(CREWLESS_S - 5, 0.1);
    expect(bob.raven.voyage()).not.toBeNull();
    bob.run(10, 0.1);
    expect(bob.raven.voyage()).toBeNull();
    expect(bob.raven.now()).toBe(berth);
  });

  it('is home when whoever left her in space comes back after more than five minutes', () => {
    const soon = reload(inSpace(), 4 * MIN)();
    expect(soon.raven.voyage()).not.toBeNull();
    expect(soon.raven.aboard()).not.toBeNull();
    localStorage.clear();
    const late = reload(inSpace(), 6 * MIN)();
    expect(late.raven.voyage()).toBeNull();
    expect(late.raven.now()).toBe(berth);
    expect(late.raven.flewHome()).toBe(false); // someone may yet say she is still out
    late.run(8);
    expect(late.raven.flewHome()).toBe(true);
    expect(late.raven.flewHome()).toBe(false);
  });

  it('counts the minutes she was empty before the page closed', () => {
    const ann = inSpace();
    gone(ann, 'ann');
    ann.run(200, 0.1);
    expect(reload(ann, 3 * MIN)().raven.voyage()).toBeNull();
  });
});

describe('a spacewalk', () => {
  it('is not an empty ship, for whoever is out or for anyone watching', () => {
    const ann = inSpace();
    const bob = onlooker(ann);
    expect(ann.raven.goOutside(ann)).toBe(true);
    let n = 0;
    ann.run(CREWLESS_S * 1.5, 0.1, () => {
      bob.now = ann.now;
      if (n++ % 4 === 0) bob.hear(ann);
      bob.raven.tick(bob, 0.1, bob.now);
    });
    expect(ann.raven.onRope()).toBe(true);
    expect(ann.raven.voyage()).not.toBeNull();
    expect(bob.raven.outside()).toHaveLength(1);
    expect(bob.raven.voyage()).not.toBeNull();
    // Out there the button is out of reach.
    expect(ann.raven.dropAnchor(ann.now)).toBe(false);
  });
});

describe('with the anchor down', () => {
  it('drops in space or on the ground, but not at home or in the air', () => {
    const d = new Device('ann');
    d.put('ann', 0, -14.5);
    d.run(DT);
    expect(d.raven.dropAnchor(d.now)).toBe(false);
    d.raven.takeControls(d.now);
    expect(d.raven.dropAnchor(d.now)).toBe(false); // still at her berth
    d.raven.setInput({ ahead: 0, turn: 0, lift: 1 });
    d.run(5);
    expect(d.raven.landed()).toBeNull();
    expect(d.raven.dropAnchor(d.now)).toBe(false);
    // Set down somewhere else on the Earth.
    const heard = new Device('bob', d.now);
    heard.raven.hear({ rv: { ...d.raven.presence()!.rv!, v: 0, c: 0, w: 0, m: 0, l: 5 } }, heard.now, 'zed');
    heard.run(DT);
    heard.put('bob', 0, 12.8);
    heard.run(DT);
    expect(heard.raven.landed()).not.toBeNull();
    expect(heard.raven.dropAnchor(heard.now)).toBe(true);
    expect(heard.raven.takeControls(heard.now)).toBe(true);
    heard.raven.setInput({ ahead: 0, turn: 0, lift: 1 });
    heard.run(3);
    expect(heard.raven.landed()).not.toBeNull();
    expect(heard.raven.note()).toBe('anchor');
    expect(heard.raven.raiseAnchor()).toBe(true);
    heard.run(3);
    expect(heard.raven.landed()).toBeNull();
  });

  it('stops her and holds her against the pilot until it is raised', () => {
    const d = inSpace();
    d.raven.takeControls(d.now);
    d.raven.setInput({ ahead: 1, turn: 0, lift: 0 });
    d.run(4);
    expect(d.raven.readout().speed).toBeGreaterThan(20);
    expect(d.raven.dropAnchor(d.now)).toBe(true);
    d.run(12);
    expect(d.raven.readout().speed).toBeLessThan(0.1);
    expect(d.raven.note()).toBe('anchor');
    expect(d.raven.raiseAnchor()).toBe(true);
    d.run(3);
    expect(d.raven.readout().speed).toBeGreaterThan(10);
    expect(d.raven.note()).toBeNull();
  });

  it('waits empty while one of her crew is online anywhere in SWARM, then breaks after five minutes', () => {
    const ann = inSpace();
    expect(ann.raven.dropAnchor(ann.now)).toBe(true);
    const bob = onlooker(ann);
    expect(bob.raven.anchored()).toBe(true);
    gone(bob, 'ann');
    bob.linked.add('ann');
    bob.run(CREWLESS_S * 3, 0.1);
    expect(bob.raven.voyage()).not.toBeNull();
    bob.linked.clear();
    bob.linked.add('zed'); // online, but not of her crew
    bob.run(CREWLESS_S - 5, 0.1);
    expect(bob.raven.voyage()).not.toBeNull();
    bob.run(10, 0.1);
    expect(bob.raven.voyage()).toBeNull();
    expect(bob.raven.anchored()).toBe(false);
  });

  it('stays for a crew member who has gone ashore, whatever a device that cannot see them says', () => {
    const ann = inSpace();
    ann.raven.dropAnchor(ann.now);
    gone(ann, 'ann');
    ann.run(CREWLESS_S * 2, 0.1);
    expect(ann.raven.voyage()).not.toBeNull();
    const rv = ann.raven.presence()!.rv!;
    ann.raven.hear({ rv: { ...rv, e: rv.e + 1, b: 'zed', t: ann.now, o: 1 } }, ann.now, 'zed');
    ann.run(1);
    expect(ann.raven.voyage()).not.toBeNull();
    expect(ann.raven.inSpace()).toBe(true);
  });

  it('is made fast to whoever comes aboard later, and anyone aboard may raise it for all', () => {
    const ann = inSpace();
    ann.raven.dropAnchor(ann.now);
    const bob = onlooker(ann);
    bob.put('bob', 0, 0);
    bob.run(1);
    ann.now = bob.now;
    ann.hear(bob);
    ann.run(DT);
    expect(ann.raven.presence()!.rg!.p).toEqual(['ann', 'bob']);
    expect(bob.raven.raiseAnchor()).toBe(true);
    ann.hear(bob);
    expect(ann.raven.anchored()).toBe(false);
    // Old news does not drop it again.
    ann.raven.hear({ rg: { ...ann.raven.presence()!.rg!, u: undefined } }, ann.now, 'zed');
    expect(ann.raven.anchored()).toBe(false);
    expect(ann.raven.dropAnchor(ann.now)).toBe(true);
    bob.now = ann.now;
    bob.hear(ann);
    expect(bob.raven.anchored()).toBe(true);
  });

  it('holds her while you are on another page of SWARM, but not once you have left it', () => {
    const ann = inSpace();
    ann.raven.dropAnchor(ann.now);
    const open = reload(ann, 0);
    for (let i = 0; i < 30; i++) { vi.setSystemTime(Date.now() + MIN); stampOnline(); }
    const back = open();
    expect(back.raven.voyage()).not.toBeNull();
    expect(back.raven.anchored()).toBe(true);
    expect(back.raven.aboard()).not.toBeNull();
    // SWARM closed for six minutes: opening it again does not make up for them.
    const shut = reload(back, 6 * MIN);
    stampOnline();
    expect(shut().raven.voyage()).toBeNull();
  });

  it('is still out when you come back late, if another of her crew is online on another page', () => {
    const late = (crew: string[], home = false) => {
      localStorage.clear();
      const ann = inSpace();
      ann.put('peer-bob', 0, 0);
      ann.run(DT);
      ann.raven.dropAnchor(ann.now);
      const say = ann.raven.presence()!.rv!;
      const back = reload(ann, 20 * MIN)();
      expect(back.raven.voyage()).toBeNull();
      if (home) back.raven.hear({ rv: { ...say, e: say.e + 1, b: 'zed', t: back.now, o: 1 } }, back.now, 'zed');
      back.run(12); // SWARM is still connecting
      expect(back.raven.flewHome()).toBe(false);
      crew.forEach((id) => back.linked.add(id));
      back.run(2);
      return back;
    };
    const held = late(['bob']);
    expect(held.raven.voyage()).not.toBeNull();
    expect(held.raven.anchored()).toBe(true);
    expect(held.raven.aboard()).not.toBeNull();
    const lost = late(['zed']);
    expect(lost.raven.voyage()).toBeNull();
    lost.run(40);
    expect(lost.raven.flewHome()).toBe(true);
    // Whoever saw her go home knows better.
    expect(late(['bob'], true).raven.voyage()).toBeNull();
  });

  it('stamps nothing for someone who is not on her anchor', () => {
    const ann = inSpace();
    reload(ann, 0);
    stampOnline();
    expect(JSON.parse(localStorage.getItem(STORE_KEY)!).held).toBe(false);
    expect(lastOnline()).toBe(0);
  });
});

describe('the record', () => {
  it('ends the same on every device, whatever order the news comes in', () => {
    const news = [{ s: 5, d: 9, p: ['a'] }, { s: 5, d: 10, p: ['b'] }, { s: 5, d: 10, p: ['c'], u: 1 }, { s: 5, d: 10, p: ['a'] }];
    const orders = [[0, 1, 2, 3], [3, 2, 1, 0], [2, 0, 3, 1], [1, 3, 0, 2]];
    for (const order of orders) {
      const a = new ShipAnchor();
      for (const i of order) a.hear(news[i], 20);
      expect(a.wire(5)).toEqual({ s: 5, d: 10, p: ['a', 'b', 'c'], u: 1 });
      expect(a.down(5)).toBeNull();
    }
  });

  it('settles two full lists that name different people', () => {
    const list = (from: number) => Array.from({ length: ANCHOR_NAMES_MAX }, (_, i) => `p${String(from + i).padStart(2, '0')}`);
    const [a, b] = [new ShipAnchor(), new ShipAnchor()];
    a.hear({ s: 5, d: 10, p: list(0) }, 20);
    b.hear({ s: 5, d: 10, p: list(3) }, 20);
    a.hear(b.wire(5), 20);
    b.hear(a.wire(5), 20);
    expect(b.wire(5)).toEqual(a.wire(5));
  });

  it('believes nothing impossible, and belongs to one voyage', () => {
    const good = { s: 5, d: 9, p: ['a'] };
    expect(decodeAnchor(good, 20)).toEqual(good);
    for (const bad of [{ s: 'x' }, { d: 99 }, { d: NaN }, { p: 'a' }, { p: [''] }, { p: [1] }, { p: Array(22).fill('a') }]) {
      expect(decodeAnchor({ ...good, ...bad }, 20), JSON.stringify(bad)).toBeNull();
    }
    const a = new ShipAnchor();
    a.hear(good, 20);
    expect(a.down(5)).not.toBeNull();
    expect(a.down(6)).toBeNull();
    expect(a.down(null)).toBeNull();
  });
});

describe('the button', () => {
  it('is by the back door, across it from the way out', () => {
    const at = STATIONS.find((s) => s.id === 'anchor')!;
    expect(roomAt(at.x, at.z)).toBe('engine');
    expect(Math.sign(ANCHOR_BUTTON.x)).toBe(-Math.sign(HOME_BUTTON.x));
  });
});
