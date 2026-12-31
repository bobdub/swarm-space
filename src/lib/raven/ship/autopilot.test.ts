import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DRAGON_ROOST_TOP_M } from '@/lib/brain/dragons';
import { GAME_DAY_SECONDS, earthLocalToWorld, getEarthPose, setEarthPoseTime, type EarthPose, type Vec3 } from '@/lib/brain/earth';
import { EARTH_FRAME, footingById, fromFrame, registerFooting, toFrame, worldToEarthLocal } from '@/lib/brain/footing';
import { getMapLandmarks } from '@/lib/brain/mapLandmarks';
import { _resetDecksForTest } from '@/lib/brain/sea/deckSupport';
import { travel } from '@/lib/brain/sea/dockSite';
import { UqrcPhysics, type Body } from '@/lib/brain/uqrcPhysics';
import { decodeAutoTo } from './autopilot';
import { getRavenBerth } from './berth';
import { RavenFlight, decodeRaven } from './flight';
import { shipFooting } from './shipDeck';
import { WORLDS, type WorldId } from './worlds';

const berth = getRavenBerth()!;
const DT = 1 / 60;
const ANY: Vec3 = [0, 1, 0];
const offs: (() => void)[] = [];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const metresFrom = (a: Vec3, b: Vec3, radius: number) => Math.acos(Math.min(1, dot(a, b))) * radius;

/** One player's ship and body, on a clock the test turns. */
class World {
  physics = new UqrcPhysics();
  raven: RavenFlight;
  constructor(public me: string, public now: number) {
    setEarthPoseTime(now);
    this.raven = new RavenFlight(berth, () => me, () => me);
    offs.push(registerFooting(shipFooting(this.raven), true));
  }
  add(id: string, x = 0, z = -14.5) {
    const pos = (this.raven as unknown as { standOn(p: object): Vec3 }).standOn({ x, y: 0, z });
    this.physics.addBody({ id, kind: id === this.me ? 'self' : 'avatar', pos, vel: [0, 0, 0], mass: 1, trust: 1, meta: { attachedTo: 'earth-surface' } } as Body);
  }
  private ride(from: EarthPose, to: EarthPose) {
    for (const b of this.physics.getBodies()) {
      const on = footingById(b.footing?.id);
      const frame = (pose: EarthPose) => on?.frame(pose) ?? EARTH_FRAME;
      b.pos = [...earthLocalToWorld(fromFrame(frame(to), toFrame(frame(from), worldToEarthLocal(b.pos, from))), to)] as Vec3;
    }
  }
  /** Until `done`, or for so long (s). */
  run(seconds: number, done?: () => boolean) {
    for (let i = 0; i < Math.round(seconds / DT); i++) {
      this.now += DT;
      const from = getEarthPose();
      setEarthPoseTime(this.now);
      this.ride(from, getEarthPose());
      this.raven.tick(this.physics, DT, this.now);
      if (done?.()) return;
    }
  }
  sit() {
    this.run(DT);
    expect(this.raven.takeControls(this.now)).toBe(true);
  }
  landed = () => !!this.raven.landed() && !this.raven.autopilot();
  sent = () => JSON.parse(JSON.stringify(this.raven.presence()));
}
function pilot(now = 1000, me = 'ann') {
  const w = new World(me, now);
  w.add(me);
  w.sit();
  return w;
}

beforeEach(() => localStorage.clear());
// Long calculation without a pause makes Vitest think the worker has died.
afterEach(() => new Promise<void>((resolve) => { setTimeout(resolve, 0); }));
afterEach(() => {
  offs.splice(0).forEach((f) => f());
  _resetDecksForTest();
  setEarthPoseTime(null);
});

describe('the autopilot', () => {
  // From the berth at different hours, so that the Earth is now in the way and now not.
  const TRIPS: [WorldId, string, number][] = [
    ['moon', 'The Moon', 0], ['moon', 'The Moon', 0.5], ['cindra', 'Cindra', 0.25], ['verdane', 'Verdane', 0.75], ['nivara', 'Nivara', 0.4],
  ];
  it.each(TRIPS)('takes her to %s and home again with nobody at the controls (%s, %s of a day)', (id, name, hour) => {
    const w = pilot(1000 + hour * GAME_DAY_SECONDS);
    expect(w.raven.startAutopilot(name, ANY, w.now)).toBe(true);
    w.raven.leaveControls(w.now);
    expect(w.raven.piloting()).toBe(false);
    let refused = 0;
    w.run(900, () => {
      const { rv } = w.raven.presence()!;
      if (!decodeRaven(JSON.parse(JSON.stringify(rv)), w.now)) refused++;
      return w.landed();
    });
    expect(refused).toBe(0);
    expect(w.raven.landed()?.world).toBe(WORLDS[id]);
    expect(w.raven.aboard()).not.toBeNull();
    w.sit();
    expect(w.raven.startAutopilot('The Earth', ANY, w.now)).toBe(true);
    w.run(1200, w.landed);
    expect(w.raven.world().id).toBe('earth');
    expect(metresFrom(w.raven.landed()!.pose.up, berth.pose.up, WORLDS.earth.radius)).toBeLessThan(150);
  });

  it('flies to a place on the Earth and lands beside it', () => {
    const volcano = getMapLandmarks().find((m) => m.kind === 'volcano')!;
    const w = pilot();
    w.raven.startAutopilot(volcano.label, volcano.n, w.now);
    let space = false;
    w.run(400, () => { space ||= w.raven.inSpace(); return w.landed(); });
    expect(space).toBe(false);
    expect(w.raven.landed()).not.toBeNull();
    expect(metresFrom(w.raven.landed()!.pose.up, volcano.n, WORLDS.earth.radius)).toBeLessThan(470);
  });

  it("crosses the dragons' mountain without leaving for space", () => {
    const throne = getMapLandmarks().find((m) => m.kind === 'dragonRoost')!.n;
    const w = pilot();
    const m = (w.raven as unknown as { motion: { n: Vec3; h: Vec3; r: number } });
    w.raven.setInput({ ahead: 0, turn: 0, lift: 1 });
    w.run(5);
    w.raven.setInput({ ahead: 0, turn: 0, lift: 0 });
    // Set down on one side of it, bound for the other.
    const way: Vec3 = Math.abs(throne[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
    const d = dot(way, throne);
    const h = way.map((v, i) => v - throne[i] * d) as Vec3;
    const l = Math.hypot(...h);
    const out = h.map((v) => v / l) as Vec3;
    m.motion.n = travel(throne, out, 700);
    m.motion.h = travel(throne, out, 700 + Math.PI / 2 * WORLDS.earth.radius).map((v) => -v) as Vec3;
    m.motion.r = WORLDS.earth.radius + 100;
    const goal = travel(throne, out.map((v) => -v) as Vec3, 700);
    w.raven.startAutopilot('Far side', goal, w.now);
    let high = 0;
    let space = false;
    const at = () => (w.raven as unknown as { motion: { n: Vec3; r: number } }).motion;
    w.run(500, () => {
      high = Math.max(high, at().r - WORLDS.earth.radius);
      space ||= w.raven.inSpace();
      expect(decodeRaven(w.sent().rv, w.now)).not.toBeNull();
      return !w.raven.autopilot();
    });
    expect(high).toBeGreaterThan(DRAGON_ROOST_TOP_M);
    expect(space).toBe(false);
    // The ground around the goal may be under water: the nearest that will do is near enough.
    expect(w.raven.landed()).not.toBeNull();
    expect(metresFrom(at().n, goal, WORLDS.earth.radius)).toBeLessThan(470);
  });

  it('gives up over open sea, and hovers', () => {
    let sea: Vec3 | null = null;
    for (let i = 0; i < 400 && !sea; i++) {
      const y = 1 - (2 * (i + 0.5)) / 400;
      const s = Math.sqrt(1 - y * y);
      const n: Vec3 = [s * Math.cos(i * 2.4), y, s * Math.sin(i * 2.4)];
      const rim = Array.from({ length: 300 }, (_, k) => {
        const a = k * 2.4;
        const east: Vec3 = [-n[2] / (s || 1), 0, n[0] / (s || 1)];
        const north: Vec3 = [n[1] * east[2], n[2] * east[0] - n[0] * east[2], -n[1] * east[0]];
        return travel(n, east.map((v, j) => v * Math.cos(a) + north[j] * Math.sin(a)) as Vec3, 30 * Math.sqrt(k));
      });
      if (rim.every((p) => WORLDS.earth.ground(p) < -1)) sea = n;
    }
    expect(sea).not.toBeNull();
    const w = pilot();
    w.raven.startAutopilot('Sea', sea!, w.now);
    w.run(90, () => !w.raven.autopilot());
    expect(w.raven.autopilot()).toBeNull();
    expect(w.raven.nowhereToLand()).toBe('Sea');
    w.run(8);
    expect(w.raven.landed()).toBeNull();
    expect(w.raven.readout().speed).toBe(0);
  });

  it('gives her back the moment the pilot steers, or presses the button', () => {
    const w = pilot();
    w.raven.startAutopilot('The Moon', ANY, w.now);
    w.run(3);
    w.raven.setInput({ ahead: 0, turn: 0, lift: 0 });
    expect(w.raven.autopilot()?.name).toBe('The Moon');
    w.raven.setInput({ ahead: 0, turn: 1, lift: 0 });
    expect(w.raven.autopilot()).toBeNull();
    w.raven.setInput({ ahead: 0, turn: 0, lift: 0 });
    w.raven.startAutopilot('The Moon', ANY, w.now);
    w.raven.stopAutopilot();
    w.run(8);
    expect(w.raven.readout().climb).toBe(0);
    expect(w.raven.inSpace()).toBe(false);
  });

  it('is only for whoever has the controls, waits for the anchor, and follows the navigator', () => {
    const w = pilot();
    w.raven.startAutopilot('The Moon', ANY, w.now);
    w.raven.leaveControls(w.now);
    expect(w.raven.startAutopilot('Cindra', ANY, w.now)).toBe(false);
    w.run(60, () => w.raven.inSpace());
    expect(w.raven.dropAnchor(w.now)).toBe(true);
    w.run(20);
    expect(w.raven.readout().speed).toBeLessThan(1);
    expect(w.raven.autopilot()?.name).toBe('The Moon');
    w.raven.raiseAnchor();
    w.run(20);
    expect(w.raven.readout().speed).toBeGreaterThan(10);
    w.raven.crew.setCourse(ANY, 'Cindra', w.now, true);
    w.run(DT);
    expect(w.raven.autopilot()).toMatchObject({ k: 'cindra' });
  });

  it('is seen by a friend aboard, who carries on when the pilot drops out', () => {
    const a = pilot();
    const b = new World('bob', a.now);
    b.add('ann');
    b.add('bob', 0, -8);
    a.add('bob', 0, -8);
    a.raven.startAutopilot('The Moon', ANY, a.now);
    a.raven.leaveControls(a.now);
    const step = (seconds: number) => {
      for (let t = 0; t < seconds; t += 0.3) {
        const from = a.now;
        a.run(0.3);
        b.now = from;
        setEarthPoseTime(from);
        b.run(0.3);
        b.raven.hear(a.sent(), b.now, 'ann');
        a.raven.hear(b.sent(), a.now, 'bob');
      }
    };
    step(6);
    expect(b.raven.autopilot()?.name).toBe('The Moon');
    expect(b.raven.pilot(b.now)).toBeNull();
    // Ann's page closes.
    b.physics.removeBody('ann');
    b.run(8);
    expect(b.sent().rv.b).toBe('ann');
    b.run(8);
    expect(b.sent().rv).toMatchObject({ b: 'bob', m: 0, a: { k: 'moon' } });
    // Ann comes back to it: Bob's word is newer, and hers no longer counts.
    a.raven.hear(b.sent(), b.now, 'bob');
    expect(a.sent().rv.b).toBe('bob');
    b.run(400, b.landed);
    expect(b.raven.landed()?.world).toBe(WORLDS.moon);
  });

  it('stays on for whoever sits down, until they steer', () => {
    const w = pilot();
    w.raven.startAutopilot('The Moon', ANY, w.now);
    w.raven.leaveControls(w.now);
    w.run(5);
    w.sit();
    expect(w.raven.autopilot()?.name).toBe('The Moon');
  });

  it('believes no nonsense about where she is bound', () => {
    expect(decodeAutoTo({ k: 'moon', name: 'The Moon' })).toEqual({ k: 'moon', name: 'The Moon' });
    for (const bad of [null, 1, {}, { k: 'pluto', name: 'x' }, { k: 'earth', name: '' }, { k: 'earth', name: 'x', n: [1, 1, 1] }, { k: 'earth', name: 'x', n: [NaN, 0, 1] }]) expect(decodeAutoTo(bad)).toBeNull();
    expect(decodeAutoTo({ k: 'earth', name: 'x'.repeat(99) })!.name).toHaveLength(24);
  });
});
