import { daylightAt, timeOfDaylight } from './daylight';
import { POST_FILLS_S, SUPPLY_LASTS_S } from './supplies';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { quatRotate, BODY_SHELL_RADIUS, EARTH_RADIUS, FOOT_CUSHION, SHARED_VILLAGE_ISLAND_ANCHOR, earthLocalToWorld, getEarthPose, getEarthPoseTime, worldPosToLocalNormal, type Vec3 } from '@/lib/brain/earth';
import { BAR_FORWARD_M, BAR_HALF_W_M, BAR_RIGHT_M } from '@/lib/brain/barSite';
import { blockWorldPos, getBuilderBlockEngine } from '@/lib/brain/builderBlockEngine';
import { groundElevationAt } from '@/lib/brain/groundHeight';
import { _resetDecksForTest } from '@/lib/brain/sea/deckSupport';
import { travel } from '@/lib/brain/sea/dockSite';
import type { Body } from '@/lib/brain/uqrcPhysics';
import { loungeDeck } from '@/lib/pub/pubLounge';
import { earthToShip, getRavenBerth, shipToEarth } from './berth';
import { HOME_FROM_AIR_S, PILOT_SILENT_S, RavenFlight, SPEED_MAX, decodeAboard, decodeRaven, landingAt, newer } from './flight';
import { CREW_MAX } from './crew';
import { WORLDS } from './worlds';
import { BOW_Z, BUNK_SPOTS, HELM, SOLIDS, STERN_Z, TAVERN_LANDING, WALL_PANEL, confineInShip, shipCameraReach } from './shipLayout';
import { PUB_DOOR, pubLandingPos } from './tavernDoor';

const berth = getRavenBerth()!;
const DT = 1 / 60;
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** One player's world: their bodies and their Raven, on a clock the test turns. */
class World {
  bodies = new Map<string, Body>();
  raven: RavenFlight;
  now = 1000;
  constructor(public me: string) { this.raven = new RavenFlight(berth, () => me, () => me); }
  getBodies = () => [...this.bodies.values()];
  getBody = (id: string) => this.bodies.get(id);
  put(id: string, x: number, z: number, y = 0) {
    const q = shipToEarth(this.raven.now().pose, x, y, z);
    const r = Math.hypot(...q);
    const k = (r + BODY_SHELL_RADIUS - EARTH_RADIUS + FOOT_CUSHION) / r;
    const local = q.map((v) => v * k) as Vec3;
    this.bodies.set(id, {
      id, kind: id === this.me ? 'self' : 'avatar', pos: earthLocalToWorld(local, getEarthPose()), vel: [0, 0, 0], mass: 1, trust: 1,
      local, meta: { attachedTo: 'earth-surface' },
    } as Body);
  }
  where(id: string) {
    const p = this.bodies.get(id)!.local as Vec3;
    const r = Math.hypot(...p);
    const k = (r - BODY_SHELL_RADIUS - FOOT_CUSHION + EARTH_RADIUS) / r;
    return earthToShip(this.raven.now().pose, p.map((v) => v * k) as Vec3);
  }
  run(seconds: number, each?: () => void) {
    for (let i = 0; i < Math.round(seconds / DT); i++) {
      this.now += DT;
      each?.();
      this.raven.tick(this, DT, this.now);
    }
  }
}

/** A pilot at the controls, aloft at about 60 m. */
function aloft(me = 'ann') {
  const w = new World(me);
  w.put(me, 0, -14.5);
  w.run(DT);
  expect(w.raven.takeControls(w.now)).toBe(true);
  w.raven.setInput({ ahead: 0, turn: 0, lift: 1 });
  w.run(7);
  w.raven.setInput({ ahead: 0, turn: 0, lift: 0 });
  w.run(3);
  return w;
}

beforeEach(() => localStorage.clear());
afterEach(() => {
  _resetDecksForTest();
  const engine = getBuilderBlockEngine();
  for (const b of engine.listBlocks()) engine.removeBlock(b.id);
});

describe('the crew calendar aboard', () => {
  it('reaches a crewmate in presence, and is not sent from ashore', () => {
    const [ann, bob] = [new World('ann'), new World('bob')];
    ann.put('ann', 0, -8);
    ann.run(DT);
    const now = getEarthPoseTime();
    expect(ann.raven.calendar.check(now, true)).toBe(true);
    bob.raven.hear(JSON.parse(JSON.stringify(ann.raven.presence())), now + 1, 'ann');
    expect(bob.raven.calendar.today(now + 1)).toBe('crew');
    expect(bob.raven.presence()?.rn).toBeUndefined();
  });
});

describe('taking the controls', () => {
  it('needs you aboard, and begins the voyage', () => {
    const w = new World('ann');
    w.run(DT);
    expect(w.raven.takeControls(w.now)).toBe(false);
    w.put('ann', 0, -14.5);
    w.run(DT);
    expect(w.raven.voyage()).toBeNull();
    expect(w.raven.takeControls(w.now)).toBe(true);
    expect(w.raven.voyage()).toBeCloseTo(w.now, 3);
    w.run(1);
    const at = w.where('ann');
    expect(at.x).toBeCloseTo(HELM.x, 3);
    expect(at.z).toBeCloseTo(HELM.z, 3);
    expect(w.raven.landed()).toBe(berth);
  });

  it('begins nothing if you let go before leaving the ground', () => {
    const w = new World('ann');
    w.put('ann', 0, -14.5);
    w.run(DT);
    w.raven.takeControls(w.now);
    w.run(1);
    w.raven.leaveControls(w.now);
    expect(w.raven.voyage()).toBeNull();
    expect(w.raven.now()).toBe(berth);
  });
});

describe('flying', () => {
  it('lifts off with the ramp up, hovers, flies and stays level', () => {
    const w = aloft();
    expect(w.raven.landed()).toBeNull();
    expect(w.raven.readout().height).toBeGreaterThan(40);
    const from = w.raven.now().pose;
    w.run(2);
    expect(w.raven.now().pose.deckRadius).toBeCloseTo(from.deckRadius, 1);
    w.raven.setInput({ ahead: 1, turn: 0, lift: 0 });
    w.run(12);
    expect(w.raven.readout().speed).toBeCloseTo(SPEED_MAX, 1);
    const { up, heading, starboard } = w.raven.now().pose;
    expect(Math.acos(dot(up, from.up)) * EARTH_RADIUS).toBeGreaterThan(300);
    expect(dot(up, heading)).toBeCloseTo(0, 9);
    expect(dot(up, starboard)).toBeCloseTo(0, 9);
  });

  it('carries everyone aboard, where they stand', () => {
    const w = aloft();
    w.put('bea', -3, 12);
    w.raven.setInput({ ahead: 1, turn: 0.7, lift: 0.5 });
    w.run(10);
    const at = w.where('bea');
    expect(at.x).toBeCloseTo(-3, 4);
    expect(at.y).toBeCloseTo(0, 4);
    expect(at.z).toBeCloseTo(12, 4);
  });

  it('takes someone on the ramp in with it, and leaves those outside behind', () => {
    const w = new World('ann');
    w.put('ann', 0, -14.5);
    w.put('ramp', 0, STERN_Z + 2, -0.6);
    w.put('out', 9, 0, -2.5);
    const still = [...w.bodies.get('out')!.local!];
    w.run(DT);
    w.raven.takeControls(w.now);
    w.raven.setInput({ ahead: 0, turn: 0, lift: 1 });
    w.run(3);
    expect(w.where('ramp').z).toBeCloseTo(STERN_Z - 0.4, 3);
    expect(w.bodies.get('out')!.local).toEqual(still);
  });

  it('never flies into the ground, whatever the pilot does', () => {
    const w = aloft();
    w.raven.setInput({ ahead: 1, turn: 0.12, lift: -1 });
    let least = Infinity;
    w.run(90, () => {
      const { pose, rampLength } = w.raven.now();
      if (rampLength) return;
      for (const [x, z] of [[0, -17], [0, 0], [5, 10], [-5, 10]]) {
        const p = shipToEarth(pose, x, 0, z);
        const r = Math.hypot(...p);
        least = Math.min(least, r - EARTH_RADIUS - Math.max(0, groundElevationAt(p.map((v) => v / r) as Vec3)));
      }
    });
    expect(least).toBeGreaterThan(1);
  });
});

describe('her air, power and heat', () => {
  it('are full at home, run down in the air, and hurt nobody on the ground', () => {
    const w = new World('ann');
    w.put('ann', 0, -14.5);
    w.run(DT);
    expect(w.raven.level('air', w.now + 1e6)).toBe(1);
    expect(w.raven.keepsGhost()).toBe(false);
    w.raven.takeControls(w.now);
    w.run(1);
    const late = w.now + 2 * SUPPLY_LASTS_S;
    expect(w.raven.level('power', late)).toBe(0);
    expect(w.raven.level('air', late)).toBe(1);
    expect(w.raven.runOut(late)).toEqual([]);
    const up = aloft();
    expect(up.raven.runOut(up.now + 2 * SUPPLY_LASTS_S)).toEqual(['air', 'power', 'heat']);
  });
});

describe('landing', () => {
  it('comes down on open ground beside her berth, puts the ramp out and lets you off', () => {
    const w = aloft();
    w.raven.setInput({ ahead: 0, turn: 0, lift: -1 });
    w.run(25);
    const landed = w.raven.landed()!;
    expect(landed).not.toBeNull();
    expect(landed.rampLength).toBeGreaterThan(1);
    expect(landed.pose.deckRadius).toBeCloseTo(berth.pose.deckRadius, 1);
    // And off again.
    w.raven.setInput({ ahead: 0, turn: 0, lift: 1 });
    w.run(2);
    expect(w.raven.landed()).toBeNull();
  });

  it('refuses the sea, and ground that something stands on', () => {
    const { up, heading } = berth.pose;
    expect(landingAt(up, heading, []).why).toBeNull();
    expect(landingAt(up, heading, [{ n: up, top: 10 }]).why).toBe('room');
    let sea: Vec3 | null = null;
    for (let d = 100; d < 2000 && !sea; d += 50) {
      const n = travel(up, berth.pose.starboard, d);
      if (groundElevationAt(n) < -5) sea = n;
      const m = travel(up, berth.pose.starboard, -d);
      if (!sea && groundElevationAt(m) < -5) sea = m;
    }
    expect(sea).not.toBeNull();
    const h = [heading[0], heading[1], heading[2]] as Vec3;
    const k = dot(h, sea!);
    const t = h.map((v, i) => v - sea![i] * k) as Vec3;
    const l = Math.hypot(...t);
    expect(landingAt(sea!, t.map((v) => v / l) as Vec3, []).why).toBe('wet');
  });
});

describe('the stern in the air', () => {
  it('is shut to walkers and to the camera', () => {
    expect(confineInShip(0, STERN_Z + 0.6, 0, 0.3, 0)!.z).toBeLessThan(STERN_Z);
    expect(confineInShip(0, STERN_Z - 0.1, 0, 0.3, 0)!.z).toBeLessThan(STERN_Z - 0.3);
    expect(confineInShip(0, STERN_Z + 0.6, 0, 0.3, 8)).toBeNull();
    expect(shipCameraReach({ x: 0, z: 13 }, { x: 0, z: 17.5 }, 0, true)).toBeLessThan(0.3);
  });
});

describe('the same flight for everyone', () => {
  /** Both worlds run; each hears the other three times a second. */
  function together(a: World, b: World, seconds: number, lag = 0.1) {
    let next = 0;
    b.now = a.now;
    const steps = Math.round(seconds / DT);
    const post: { at: number; to: World; raw: unknown }[] = [];
    for (let i = 0; i < steps; i++) {
      if (a.now >= next) {
        next = a.now + 0.33;
        for (const [from, to] of [[a, b], [b, a]]) {
          const said = from.raven.presence(from.now);
          if (said) post.push({ at: a.now + lag, to, raw: JSON.parse(JSON.stringify(said)) });
        }
      }
      while (post.length && post[0].at <= a.now) { const m = post.shift()!; m.to.raven.hear(m.raw, m.to.now); }
      a.run(DT);
      b.run(DT);
    }
  }
  const apart = (a: World, b: World) => {
    const p = shipToEarth(a.raven.now().pose, 0, 0, 0);
    const q = shipToEarth(b.raven.now().pose, 0, 0, 0);
    return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
  };

  it('shows her in the same place, and the controls taken', () => {
    const a = aloft();
    const b = new World('bob');
    a.raven.setInput({ ahead: 1, turn: 0.4, lift: 0.3 });
    together(a, b, 12);
    expect(apart(a, b)).toBeLessThan(0.6);
    expect(b.raven.flownByOther(b.now)).toBe(true);
    b.put('bob', 0, -14.5);
    b.run(DT);
    expect(b.raven.takeControls(b.now)).toBe(false);
  });

  it('tells everyone aboard the same air, power and heat', () => {
    const a = aloft();
    const b = new World('bob');
    b.put('bob', 0, 0);
    const later = (t: number) => timeOfDaylight(daylightAt(t) + SUPPLY_LASTS_S * 0.8);
    a.now = later(a.now);
    a.raven.supplies.done('engine', a.now);
    together(a, b, 1);
    expect(b.raven.level('power', b.now)).toBeGreaterThan(0.99);
    expect(b.raven.level('air', b.now)).toBeCloseTo(0.2, 1);
    expect(b.raven.runOut(b.now)).toEqual([]);
    expect(b.raven.runOut(later(b.now))).toEqual(['air', 'heat']);
    expect(b.raven.keepsGhost()).toBe(true);
  });

  it('tells everyone aboard which of the day’s tasks the crew have done', () => {
    const a = aloft();
    const b = new World('bob');
    b.put('bob', 0, 0);
    a.raven.tasks.add(['water'], a.raven.voyage()!, a.now);
    together(a, b, 1);
    expect(b.raven.tasks.done(b.raven.voyage()!, b.now)).toEqual(['water']);
    expect(b.raven.presence(b.now)?.rt?.t).toEqual(['water']);
  });

  it('refills from a post no faster with more people aboard', () => {
    const a = aloft();
    const b = new World('bob');
    together(a, b, 1);
    b.put('bob', WALL_PANEL.x1 + 0.6, 12.1);
    a.now += 2 * SUPPLY_LASTS_S;
    together(a, b, 1);
    expect(b.raven.crew.take('engineer', b.now)).toBe(true);
    const before = a.raven.level('power', a.now);
    together(a, b, 30);
    for (const w of [a, b]) expect(w.raven.level('power', w.now) - before).toBeCloseTo(30 / POST_FILLS_S, 2);
  });

  it('moves smoothly for a passenger', () => {
    const a = aloft();
    const b = new World('bob');
    together(a, b, 1);
    b.put('bob', 0, 0);
    a.raven.setInput({ ahead: 1, turn: 0.5, lift: 0 });
    let last: Vec3 | null = null;
    let biggest = 0;
    for (let i = 0; i < 40; i++) {
      together(a, b, 0.1);
      const p = b.where('bob');
      expect(p.x).toBeCloseTo(0, 3);
      expect(p.z).toBeCloseTo(0, 3);
      const q = shipToEarth(b.raven.now().pose, 0, 0, 0);
      if (last) biggest = Math.max(biggest, Math.hypot(q[0] - last[0], q[1] - last[1], q[2] - last[2]));
      last = q;
    }
    expect(biggest).toBeLessThan(SPEED_MAX * 0.1 * 1.6);
  });

  it('hands the controls over when the pilot goes silent', () => {
    const a = aloft();
    const b = new World('bob');
    together(a, b, 1);
    b.put('bob', 0, -14.5);
    b.run(PILOT_SILENT_S + 1);
    expect(b.raven.takeControls(b.now)).toBe(true);
    b.run(1);
    // The old pilot hears of it and lets go.
    a.now = b.now;
    a.raven.hear(b.raven.presence(b.now), b.now);
    expect(a.raven.piloting()).toBe(false);
  });

  it('settles a tie the same way on both sides', () => {
    const w = decodeRaven({ e: 5, b: 'ann', m: 1, n: [0, 1, 0], h: [1, 0, 0], r: EARTH_RADIUS + 20, v: 0, c: 0, w: 0, l: 0, t: 10, s: 1 }, 20)!;
    const other = { ...w, b: 'bob', t: 15 };
    expect(newer(w, other)).toBe(true);
    expect(newer(other, w)).toBe(false);
    expect(newer({ ...w, t: 11 }, w)).toBe(true);
    expect(newer({ ...other, e: 6 }, w)).toBe(true);
  });

  it('believes nothing impossible', () => {
    const good = { e: 5, b: 'ann', m: 1, n: [0, 1, 0], h: [1, 0, 0], r: EARTH_RADIUS + 20, v: 0, c: 0, w: 0, l: 0, t: 10, s: 1 };
    expect(decodeRaven(good, 20)).not.toBeNull();
    for (const bad of [{ n: [0, 5, 0] }, { h: [0, 1, 0] }, { r: 9e9 }, { v: 5000 }, { t: 1e9 }, { e: 1e12 }, { b: '' }, { l: -1 }, { c: NaN }]) {
      expect(decodeRaven({ ...good, ...bad }, 20), JSON.stringify(bad)).toBeNull();
    }
    expect(decodeAboard({ x: 0, y: 0, z: 400 })).toBeNull();
    expect(decodeAboard({ x: 1, y: 0, z: 3 })).toEqual({ x: 1, y: 0, z: 3 });
  });
});

describe('left alone', () => {
  it('goes home from the air once nobody has been aboard for a while', () => {
    const w = aloft();
    w.raven.leaveControls(w.now);
    w.run(1);
    expect(w.raven.voyage()).not.toBeNull();
    w.bodies.clear();
    w.run(HOME_FROM_AIR_S + 2);
    expect(w.raven.now()).toBe(berth);
    expect(w.raven.voyage()).toBeNull();
  });

  it('waits while someone is aboard, and does not leave without them', () => {
    const w = aloft();
    w.raven.leaveControls(w.now);
    w.run(HOME_FROM_AIR_S + 5);
    expect(w.raven.voyage()).not.toBeNull();
    // Another player, who cannot see you, sends her home.
    const say = w.raven.presence(w.now)!.rv!;
    w.raven.hear({ rv: { ...say, e: say.e + 1, b: 'zed', t: w.now, o: 1 } }, w.now);
    w.run(1);
    expect(w.raven.voyage()).not.toBeNull();
    expect(w.raven.landed()).toBeNull();
    expect(w.raven.presence(w.now)!.rv!.e).toBeGreaterThan(say.e + 1);
  });

  it('finds you aboard again after a reload', () => {
    const w = aloft();
    w.raven.leaveControls(w.now);
    w.run(2);
    const height = w.raven.now().pose.deckRadius;
    localStorage.setItem('raven-flight-v1', JSON.stringify({ at: Date.now(), wire: w.raven.presence(w.now)!.rv, spot: { x: 1, y: 0, z: 3 } }));
    const again = new World('ann');
    again.now = w.now;
    again.put('ann', 40, 0, -2);
    again.raven.recall(again.now);
    again.run(1);
    expect(again.raven.now().pose.deckRadius).toBeCloseTo(height, 2);
    expect(again.where('ann').z).toBeCloseTo(3, 3);
    expect(again.raven.aboard()).not.toBeNull();
  });

  it('keeps your journey for a day where she stands on the Earth, but not an empty ship', () => {
    const w = aloft();
    // Well away from her berth.
    w.raven.setInput({ ahead: 1, turn: 0, lift: 0 });
    w.run(6);
    w.raven.leaveControls(w.now);
    w.run(2);
    const back = (hours: number, spot: object | null) => {
      const wire = { ...w.raven.presence()!.rv!, l: 5 };
      localStorage.setItem('raven-flight-v1', JSON.stringify({ at: Date.now() - hours * 3_600_000, wire, spot, supplies: w.raven.supplies.wire() }));
      const again = new World('ann');
      again.now = w.now + hours * 3600;
      again.put('ann', 40, 0, -2);
      again.raven.recall(again.now);
      again.run(1);
      return again;
    };
    const spot = { x: 1, y: 0, z: 3 };
    const later = back(9, spot);
    expect(later.where('ann').z).toBeCloseTo(3, 2);
    // Alone, nobody used her power while you were gone.
    expect(later.raven.level('power', later.now)).toBeLessThan(0.5);
    later.run(8);
    expect(later.raven.level('power', later.now)).toBeGreaterThan(0.95);
    expect(back(25, spot).raven.voyage()).toBeNull();
    expect(back(1, null).raven.voyage()).toBeNull();
    expect(back(0.1, null).raven.voyage()).not.toBeNull();
    // Someone who could not see you aboard has sent her home meanwhile: you still have your journey.
    const news = back(1, spot);
    const rv = { ...JSON.parse(JSON.stringify(news.raven.presence()!.rv)), b: 'zed', o: 1, t: news.now };
    rv.e += 5;
    news.raven.hear({ rv }, news.now, 'zed');
    news.run(1);
    expect(news.raven.voyage()).not.toBeNull();
    expect(news.raven.aboard()).not.toBeNull();
  });

  it('gives the pilot a clear view: past the bow, or from behind and never under the ground', () => {
    const w = aloft();
    const { pose } = w.raven.now();
    const at = (ahead: Vec3, outside: boolean) => earthToShip(pose, w.raven.pilotEye(quatRotate(getEarthPose().spinQuat, ahead), outside));
    expect(at(pose.heading, false).z).toBeLessThan(BOW_Z);
    const back = at(pose.heading, true);
    expect(back.z).toBeGreaterThan(STERN_Z + 15);
    expect(back.y).toBeGreaterThan(6);
    // Low down the horizon is level with the eye; high up the view tips after it.
    expect(w.raven.horizonTip()).toBe(0);
    const high = vi.spyOn(w.raven, 'drawing').mockReturnValue({ ...pose, origin: pose.up.map((v) => v * (EARTH_RADIUS + 1500)) as Vec3 } as never);
    expect(w.raven.horizonTip()).toBeGreaterThan(0.2);
    expect(w.raven.horizonTip()).toBeLessThan(0.5);
    high.mockRestore();
    // Looking up from low over the ground, the eye would swing down into it.
    const eye = w.raven.pilotEye(quatRotate(getEarthPose().spinQuat, pose.up), true);
    const r = Math.hypot(...eye);
    expect(r).toBeGreaterThan(EARTH_RADIUS + WORLDS.earth.surface(eye.map((v) => v / r) as Vec3) + 1.9);
  });
});

describe('the view at the controls', () => {
  it('is yours while she flies on, and comes back to the bow when you steer', () => {
    const w = aloft();
    const face = () => w.raven.viewTurn([1, 0, 0], [0, 0, 1]).face;
    w.raven.faced();
    expect(face()).toBeNull();
    for (const input of [{ ahead: 1, turn: 0, lift: 0 }, { ahead: 0, turn: -1, lift: 0 }, { ahead: 0, turn: 0, lift: 1 }]) {
      w.raven.setInput(input);
      expect(face()).not.toBeNull();
      w.raven.setInput({ ahead: 0, turn: 0, lift: 0 });
      expect(face()).toBeNull();
    }
    w.raven.setInput({ ahead: 1, turn: 0, lift: 0 });
    w.raven.leaveControls(w.now);
    expect(w.raven.steering()).toBe(false);
  });
});

describe('the tavern door', () => {
  it('sets you down aboard, on the ground or under way, facing the bow', () => {
    for (const w of [new World('ann'), aloft('ann')]) {
      w.raven.leaveControls(w.now);
      w.raven.goAshore();
      w.put('ann', 0, 120, -5);
      w.run(DT);
      expect(w.raven.aboard()).toBeNull();
      expect(w.raven.stepAboard(w as never, { ...TAVERN_LANDING })).toBe(true);
      w.run(1);
      expect(w.raven.aboard()).not.toBeNull();
      expect(w.where('ann').x).toBeCloseTo(TAVERN_LANDING.x, 2);
      expect(w.where('ann').z).toBeCloseTo(TAVERN_LANDING.z, 2);
      expect(w.raven.viewTurn([1, 0, 0], [0, 0, 1]).face).not.toBeNull();
    }
  });

  it('lets you leave mid-journey and come back to the same voyage', () => {
    const w = aloft('ann');
    const since = w.raven.voyage();
    w.raven.leaveControls(w.now);
    w.raven.steppedAshore(0);
    w.put('ann', 60, 0, -30);
    w.run(10);
    expect(w.raven.aboard()).toBeNull();
    expect(w.raven.landed()).toBeNull();
    expect(w.raven.stepAboard(w as never, { ...TAVERN_LANDING })).toBe(true);
    w.run(1);
    expect(w.raven.aboard()).not.toBeNull();
    expect(w.raven.voyage()).toBe(since);
    expect(w.raven.takeControls(w.now)).toBe(true);
  });

  it('turns your view into the pub once, then leaves it to you', () => {
    const w = new World('ann');
    w.put('ann', 0, -14.5);
    w.run(DT);
    w.put('ann', 0, 120, -5);
    w.raven.steppedAshore(1.5);
    expect(w.raven.viewTurn([1, 0, 0], [0, 0, 1])).toEqual({ turn: 0, face: 1.5 });
    w.raven.faced();
    expect(w.raven.viewTurn([1, 0, 0], [0, 0, 1]).face).toBeNull();
  });

  it('lands you clear of the walls in the pub, in reach of the way back', () => {
    const deck = loungeDeck('t', SHARED_VILLAGE_ISLAND_ANCHOR, BAR_RIGHT_M, BAR_FORWARD_M);
    const pos = pubLandingPos();
    const n = worldPosToLocalNormal(pos, getEarthPose());
    expect(deck.confine!(n, groundElevationAt(n), 0.3)).toBeNull();
    expect(PUB_DOOR.r).toBeLessThan(BAR_HALF_W_M);
    const door = blockWorldPos({ anchorPeerId: SHARED_VILLAGE_ISLAND_ANCHOR, rightOffset: BAR_RIGHT_M + PUB_DOOR.r, forwardOffset: BAR_FORWARD_M + PUB_DOOR.f, upOffset: 0 });
    expect(Math.hypot(pos[0] - door[0], pos[1] - door[1], pos[2] - door[2])).toBeLessThan(2.2);
  });

  it('has no place for an eighth person until someone leaves', () => {
    const zed = new World('zed');
    for (let i = 0; i < CREW_MAX; i++) zed.put(`peer-p${i}`, 0, i);
    zed.put('zed', 60, 0, -5);
    zed.run(DT);
    expect(zed.raven.full()).toBe(true);
    expect(zed.raven.stepAboard(zed as never, { ...TAVERN_LANDING })).toBe(false);
    zed.bodies.delete('peer-p3');
    zed.run(DT);
    expect(zed.raven.full()).toBe(false);
  });
});

describe('a crew of seven', () => {
  const tell = (w: World, id: string, rd: object) => w.raven.hear({ rd: { x: 0, y: 0, z: 0, ...rd } }, w.now, id);

  it('turns an eighth away at the ramp, and lets them on when someone leaves', () => {
    const w = new World('zed');
    for (let i = 0; i < 7; i++) {
      w.put(`peer-p${i}`, 0, i);
      tell(w, `p${i}`, { j: 10 + i });
    }
    w.put('zed', 0, STERN_Z - 1);
    w.run(0.5);
    expect(w.raven.turnedAway()).toBe(1);
    expect(w.raven.aboard()).toBeNull();
    expect(w.where('zed').z).toBeGreaterThan(STERN_Z + berth.rampLength);
    w.bodies.delete('peer-p3');
    w.put('zed', 0, STERN_Z - 1);
    w.run(0.5);
    expect(w.raven.aboard()).not.toBeNull();
    expect(w.raven.crew.aboard()).toHaveLength(CREW_MAX);
  });

  it('comes round faster with a co-pilot at work', () => {
    const turned = (copilot: boolean) => {
      const w = new World('ann');
      w.put('ann', 0, -14.5);
      w.put('peer-bob', -2.6, -13.9);
      w.run(DT);
      w.raven.takeControls(w.now);
      w.raven.setInput({ ahead: 0, turn: 0, lift: 1 });
      w.run(6);
      if (copilot) tell(w, 'bob', { j: 1, p: 'copilot', q: 2 });
      w.raven.setInput({ ahead: 0, turn: 1, lift: 0 });
      const before = w.raven.now().pose.heading;
      w.run(2);
      return Math.acos(Math.min(1, dot(before, w.raven.now().pose.heading)));
    };
    expect(turned(true)).toBeGreaterThan(turned(false) * 1.3);
  });

  it('has a bunk for each of the crew, none of them in another or across a doorway', () => {
    expect(BUNK_SPOTS).toHaveLength(CREW_MAX);
    const bunks = SOLIDS.filter((s) => s.id.startsWith('bunk'));
    for (const [i, a] of bunks.entries()) {
      for (const b of [...bunks.slice(i + 1), ...SOLIDS.filter((s) => !bunks.includes(s))]) {
        expect(a.x0 < b.x1 && b.x0 < a.x1 && a.z0 < b.z1 && b.z0 < a.z1, `${a.id} and ${b.id}`).toBe(false);
      }
    }
  });

  it('climbs faster with an engineer at work', () => {
    const climb = (engineer: boolean) => {
      const w = new World('ann');
      w.put('ann', 0, -14.5);
      w.put('peer-bob', 0, 12);
      w.run(DT);
      w.raven.takeControls(w.now);
      w.raven.setInput({ ahead: 0, turn: 0, lift: 1 });
      if (engineer) tell(w, 'bob', { j: 1, p: 'engineer', q: 2 });
      w.run(3);
      return w.raven.readout().climb;
    };
    expect(climb(true)).toBeGreaterThan(climb(false) * 1.3);
  });

  it('lets someone who dropped out come back to the same voyage, and nobody else', () => {
    const pilot = aloft();
    const rv = () => JSON.parse(JSON.stringify(pilot.raven.presence()!.rv));
    const s = pilot.raven.voyage()!;
    localStorage.setItem('raven-place-v1', JSON.stringify({ at: Date.now() - 3_600_000, s, j: 7, spot: { x: 1, y: 0, z: 3 } }));
    localStorage.removeItem('raven-flight-v1');
    const back = new World('bob');
    back.now = pilot.now;
    back.put('bob', 40, 0, -2);
    back.raven.recall(back.now);
    back.run(0.5);
    expect(back.raven.canReturn()).toBe(false); // nothing heard of her yet
    back.raven.hear({ rv: rv() }, back.now, 'ann');
    back.run(0.5);
    expect(back.raven.aboard()).not.toBeNull(); // by itself
    expect(back.where('bob').x).toBeCloseTo(1, 2);
    expect(back.where('bob').z).toBeCloseTo(3, 2);
    expect(back.raven.presence()!.rd!.j).toBe(7);

    const other = new World('cat');
    other.now = pilot.now;
    localStorage.setItem('raven-place-v1', JSON.stringify({ at: Date.now(), s: s - 500, j: 7, spot: { x: 1, y: 0, z: 3 } }));
    localStorage.removeItem('raven-flight-v1');
    other.raven.recall(other.now);
    other.raven.hear({ rv: rv() }, other.now, 'ann');
    other.run(0.5);
    expect(other.raven.canReturn()).toBe(false);
  });

  it('holds a sleeper in their bunk, one to a bunk, until they get up', () => {
    const w = aloft();
    w.put('peer-bob', 3, BUNK_SPOTS[0].z);
    tell(w, 'bob', { j: 1, p: 'bunk0', q: 2 });
    w.run(DT);
    expect(w.raven.asleep('bob')).not.toBeNull();
    expect(w.raven.lieDown('bunk1', w.now)).toBe(false); // at the controls
    w.raven.leaveControls(w.now);
    w.put('ann', 3, BUNK_SPOTS[1].z);
    w.run(DT);
    expect(w.raven.lieDown('bunk0', w.now)).toBe(false);
    expect(w.raven.lieDown('bunk1', w.now)).toBe(true);
    w.run(1);
    expect(w.raven.presence()!.rd).toMatchObject({ p: 'bunk1' });
    // Pushed about by the walls, but still in bed; and never drawn standing.
    w.put('ann', 2, BUNK_SPOTS[1].z);
    w.run(DT);
    expect(w.where('ann').x).toBeCloseTo(BUNK_SPOTS[1].lie.x, 2);
    expect(dot(w.raven.asleep(null)!, w.raven.asleep('bob')!)).toBeCloseTo(1, 6);
    w.raven.getUp(w);
    w.run(DT);
    expect(w.where('ann').x).toBeCloseTo(BUNK_SPOTS[1].up.x, 2);
    expect(w.raven.asleep(null)).toBeNull();
    for (const b of BUNK_SPOTS) expect(confineInShip(b.up.x, b.up.z, 0, 0.3, 0)).toBeNull();
  });

  it('gives your place up when you go home by the back door', () => {
    const w = aloft();
    w.raven.leaveControls(w.now);
    w.run(1);
    w.raven.goAshore();
    w.put('ann', 60, 0, -30);
    w.run(3);
    expect(w.raven.aboard()).toBeNull();
    expect(w.raven.canReturn()).toBe(false);
    expect(w.raven.voyage()).not.toBeNull(); // she flies on
  });

  it('forgets your place when you walk off, and puts you back when you are swept away in the air', () => {
    const w = aloft();
    w.raven.leaveControls(w.now);
    w.run(1);
    const stood = w.where('ann');
    w.put('ann', 60, 0, -30);
    w.run(1);
    expect(w.where('ann').x).toBeCloseTo(stood.x, 1);
    expect(w.raven.aboard()).not.toBeNull();
    w.raven.takeControls(w.now);
    w.raven.setInput({ ahead: 0, turn: 0, lift: -1 });
    w.run(25);
    expect(w.raven.landed()).not.toBeNull();
    w.raven.leaveControls(w.now);
    w.put('ann', 60, 0, -3);
    w.run(3);
    expect(w.raven.canReturn()).toBe(false);
  });

  it('knows the ground below for the lookout', () => {
    const w = aloft();
    expect(w.raven.groundBelow(w.now)).toBeNull();
  });
});
