import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  EARTH_RADIUS, GAME_DAY_SECONDS, MOON_ORBIT_RADIUS, MOON_RADIUS, beginEarthFrame, earthLocalToWorld, getEarthPose, getEarthPoseAt, setEarthPoseTime,
  type EarthPose, type Vec3,
} from '@/lib/brain/earth';
import * as THREE from 'three';
import { BODY_LIFT_M, EARTH_FRAME, footingAt, footingById, fromFrame, registerFooting, toFrame, worldToEarthLocal } from '@/lib/brain/footing';
import { MOON_GLOBE, MOON_GRAVITY, moonFrame, moonGroundAt, moonShapeAt } from '@/lib/brain/moon';
import { globeGeometry } from '@/lib/brain/globeGeometry';
import { _resetDecksForTest, registerDeckSurface } from '@/lib/brain/sea/deckSupport';
import { JUMP_SPEED, UqrcPhysics, type Body } from '@/lib/brain/uqrcPhysics';
import * as physicsModule from '@/lib/brain/uqrcPhysics';
import { earthToShip, getRavenBerth, originOf, shipToEarth } from './berth';
import { saySight, sightOf } from './crew';
import { DEEP_MAX, RavenFlight, SPACE_MAX, SPEED_MAX, decodeWalk, decodeRaven, landingAt } from './flight';
import * as flightModule from './flight';
import { boardFromTavern, carryToPub, goToTavern, pubLandingPos } from './tavernDoor';
import { INTO_THE_PUB } from './tavernDoorSite';
import { ravenDeck, ropeFooting, shipFooting } from './shipDeck';
import { HELM, STERN_Z, TAVERN_LANDING } from './shipLayout';
import { isCindraLava } from '@/lib/brain/cindraLava';
import { recordPoseAt } from '@/lib/brain/recordSky';
import { PLANETS, PLANET_IDS, planetFrame, pullAt } from '@/lib/brain/planets';
import { SPACE_EDGE_M, WORLDS, frameOf, nearestWorld, wayIn, type WorldId } from './worlds';

const berth = getRavenBerth()!;
const DT = 1 / 60;
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (v: Vec3): Vec3 => { const l = Math.hypot(...v); return [v[0] / l, v[1] / l, v[2] / l]; };
/** The hours of a day, from the Moon at its highest over the berth to its lowest. */
const HOURS = Array.from({ length: 200 }, (_, i) => (i * GAME_DAY_SECONDS) / 200)
  .map((t) => ({ t, up: dot(berth.pose.up, unit(moonFrame(getEarthPoseAt(t)).origin)) }))
  .sort((a, b) => b.up - a.up);
const START = HOURS[0].t;
/** And one with it on the far side of the Earth. */
const MOON_DOWN = HOURS[HOURS.length - 1].t;

/** Every world of the test: they share one clock, and so one Earth and one Moon. */
const worlds: World[] = [];
/** The clock moves on, and whoever stands still goes with what they stand on, as the physics takes them. */
function turnClock(now: number, stepped?: World) {
  const from = getEarthPose();
  setEarthPoseTime(now);
  const to = getEarthPose();
  for (const w of worlds) if (w !== stepped) w.ride(from, to);
}

/** One player's world with the game's own physics under them, on a clock the test turns. */
class World {
  physics = new UqrcPhysics();
  raven: RavenFlight;
  private off: () => void;
  constructor(public me: string, public now = START) {
    if (worlds.length) this.now = worlds[0].now;
    else setEarthPoseTime(this.now);
    this.raven = new RavenFlight(berth, () => me, () => me);
    this.off = registerFooting(shipFooting(this.raven), true);
    offs.push(this.off, registerFooting(ropeFooting(this.raven), true));
    worlds.push(this);
  }
  ride(from: EarthPose, to: EarthPose) {
    for (const b of this.physics.getBodies()) {
      const on = footingById(b.footing?.id);
      const frame = (pose: EarthPose) => on?.frame(pose) ?? EARTH_FRAME;
      b.pos = [...earthLocalToWorld(fromFrame(frame(to), toFrame(frame(from), worldToEarthLocal(b.pos, from))), to)] as Vec3;
    }
  }
  add(id: string, x: number, z: number, y = 0) {
    this.physics.addBody({ id, kind: id === this.me ? 'self' : 'avatar', pos: [0, 0, 0], vel: [0, 0, 0], mass: 1, trust: 1, meta: { attachedTo: 'earth-surface' } } as Body);
    this.move(id, x, z, y);
  }
  move(id: string, x: number, z: number, y = 0) {
    const w = (this.raven as unknown as { standOn(p: object): Vec3 }).standOn({ x, y, z });
    const b = this.physics.getBody(id)!;
    b.pos = [...w];
    b.vel = [0, 0, 0];
    b.footing = undefined;
  }
  where(id: string) {
    const p = earthToShip(this.raven.now().pose, worldToEarthLocal(this.physics.getBody(id)!.pos, getEarthPose()));
    return { ...p, y: p.y - BODY_LIFT_M };
  }
  /** Bodies step only while `walk` is on: the field is slow, and riders need only the ship. */
  run(seconds: number, each?: () => void, walk = false) {
    const step = this.physics as unknown as { tick(): void };
    for (let i = 0; i < Math.round(seconds / DT); i++) {
      this.now += DT;
      turnClock(this.now, walk ? this : undefined);
      each?.();
      if (walk) step.tick();
      this.raven.tick(this.physics, DT, this.now);
    }
  }
  fly(ahead: number, turn: number, lift: number) { this.raven.setInput({ ahead, turn, lift }); }
  /** Turn and tip her towards a world until she points at it. */
  aim(id: WorldId) {
    const { turn, rise } = sightOf(this.raven.now().pose, WORLDS[id]);
    const k = (a: number) => Math.max(-1, Math.min(1, a * 2.5));
    return { turn: k(turn), lift: k(rise), off: Math.hypot(turn, rise) };
  }
}
const offs: (() => void)[] = [];

function pilot(me = 'ann', start = START) {
  const w = new World(me, start);
  w.add(me, 0, -14.5);
  w.run(DT);
  expect(w.raven.takeControls(w.now)).toBe(true);
  return w;
}
/** Up through the last of the air. */
function inSpace(me = 'ann', start = START) {
  const w = pilot(me, start);
  w.fly(0, 0, 1);
  for (let i = 0; i < 60 && !w.raven.inSpace(); i++) w.run(1);
  expect(w.raven.inSpace()).toBe(true);
  w.fly(0, 0, 0);
  return w;
}
/** How far (m) she is from the nearest world. */
const clear = (w: World) => Math.max(0, nearestWorld('earth', originOf(w.raven.now().pose)).above);
/** All the way there and down, as a pilot would. */
function onMoon(me = 'ann') {
  const w = inSpace(me);
  toMoon(w);
  return w;
}
/** Point at a world, go, and come down on it, as a pilot would, moving on where the ground is too steep. */
function flyTo(w: World, id: WorldId, seconds = 700) {
  let recover = 0;
  const from = w.now;
  w.run(seconds, () => {
    if (w.raven.landed()) return;
    if (w.raven.inSpace()) {
      const a = w.aim(id);
      w.fly(a.off < 0.3 ? 1 : 0, a.turn, a.lift);
      return;
    }
    if (!recover && ['steep', 'hot'].includes(w.raven.note() ?? '')) recover = 600;
    w.fly(recover > 0 && recover <= 420 ? 0.4 : 0, 0, recover > 420 ? 1 : recover > 0 ? 0 : -1);
    if (recover) recover--;
  });
  w.fly(0, 0, 0);
  return w.now - from;
}
function toMoon(w: World) {
  approachAndDescend(w);
  expect(w.raven.landed()).not.toBeNull();
  w.fly(0, 0, 0);
}

/** Original simple pilot: follow the bearing, then rotate in place while descending; or, `badly`, first look for ground too steep to stand on. */
function approachAndDescend(w: World, badly = false) {
  let ticks = 0;
  let over = !badly;
  w.run(320, () => {
    if (w.raven.landed()) return;
    if (w.raven.inSpace()) {
      const a = w.aim('moon');
      w.fly(a.off < 0.3 ? 1 : 0, a.turn, a.lift);
    } else if (!over) {
      const { n, h } = w.raven.presence()!.rv!;
      const steep = landingAt(n, h, [], WORLDS.moon).why === 'steep';
      over = steep && w.raven.readout().speed < 0.5;
      w.fly(steep ? 0 : 0.1, 0, 0);
    } else w.fly(0, badly || ticks++ % 600 <= 500 ? 0 : 0.3, -1);
  });
}

/** A human can respond to a refused landing: lift, move toward new ground, then try again. */
function recoverSteepLanding(w: World) {
  let recover = 0;
  let moves = 0;
  w.run(120, () => {
    if (w.raven.landed()) return;
    if (!recover && w.raven.note() === 'steep') { recover = 600; moves++; }
    if (recover > 420) w.fly(0, 0, 1); // climb for three seconds
    else if (recover > 0) w.fly(0.4, 0, 0); // move over new ground for seven seconds
    else w.fly(0, 0, -1);
    if (recover) recover--;
  });
  return moves;
}

beforeEach(() => localStorage.clear());
// This file is over a minute of unbroken calculation on a busy machine, and Vitest
// fails the whole run ("Timeout calling onTaskUpdate") if it hears nothing for 60 s.
afterEach(() => new Promise<void>((resolve) => { setTimeout(resolve, 0); }));
afterEach(() => {
  vi.restoreAllMocks();
  offs.splice(0).forEach((f) => f());
  worlds.length = 0;
  _resetDecksForTest();
  setEarthPoseTime(null);
});

describe('the Moon', () => {
  it('invalidates a pinned Earth and Moon pose when the test clock advances', () => {
    setEarthPoseTime(START);
    const first = beginEarthFrame();
    setEarthPoseTime(START + 10);
    const second = getEarthPose();
    const expected = getEarthPoseAt(START + 10);
    expect(second.center).toEqual(expected.center);
    expect(second.moon).toEqual(expected.moon);
    expect(Math.hypot(...second.sun.map((v, i) => v - first.sun[i]))).toBeGreaterThan(0.01);
    expect(Math.hypot(...second.moon.map((v, i) => v - first.moon[i]))).toBeGreaterThan(0.01);
  });

  it('keeps one face to the Earth, on axes that stay square', () => {
    for (const t of [0, 1e4, 3e5, 9e5]) {
      const pose = getEarthPoseAt(t);
      const f = moonFrame(pose);
      for (const [a, b] of [[f.x, f.y], [f.y, f.z], [f.z, f.x]]) expect(dot(a, b)).toBeCloseTo(0, 9);
      const earth = toFrame(f, [0, 0, 0]);
      expect(Math.abs(earth[0] / -MOON_ORBIT_RADIUS - 1)).toBeLessThan(0.01);
      expect(Math.hypot(earth[1], earth[2])).toBeLessThan(1e-3);
    }
  });

  it('has the ground it is drawn with: close to its shape everywhere, and never a step', () => {
    let last = moonGroundAt([1, 0, 0]);
    for (let i = 0; i < 4000; i++) {
      const a = i * 0.0004;
      const n = unit([Math.cos(a * 3), Math.sin(a * 2.3) * 0.99, Math.sin(a * 3)]);
      const h = moonGroundAt(n);
      expect(Math.abs(h - last)).toBeLessThan(1.2);
      expect(Math.abs(h - moonShapeAt(n))).toBeLessThan(1.5);
      last = h;
    }
    for (const n of [[0, 1, 0], [0, -1, 0]] as Vec3[]) expect(Number.isFinite(moonGroundAt(n))).toBe(true);
  });

  it('is drawn facing outwards, exactly where it holds you up', () => {
    const drawn = new THREE.Mesh(globeGeometry(MOON_GLOBE, 1), new THREE.MeshBasicMaterial());
    const ray = new THREE.Raycaster();
    for (let i = 0; i < 40; i++) {
      const y = 1 - (i + 0.5) / 20;
      const n = unit([Math.cos(i * 2.4) * Math.sqrt(1 - y * y), y, Math.sin(i * 2.4) * Math.sqrt(1 - y * y)]);
      const from = new THREE.Vector3(...n).multiplyScalar(MOON_RADIUS * 1.5);
      ray.set(from, new THREE.Vector3(...n).negate());
      expect(ray.intersectObject(drawn)[0]?.point.length()).toBeCloseTo(MOON_RADIUS + moonGroundAt(n), 2);
    }
  });

  it('has plenty of ground flat enough to land on', () => {
    let good = 0;
    for (let i = 0; i < 200; i++) {
      const y = 1 - (2 * (i + 0.5)) / 200;
      const a = i * 2.39996;
      const s = Math.sqrt(1 - y * y);
      const n: Vec3 = [s * Math.cos(a), y, s * Math.sin(a)];
      const h = unit([-n[1], n[0], 0]);
      if (!landingAt(n, h, [], WORLDS.moon).why) good++;
    }
    expect(good).toBeGreaterThan(60);
  });
});

describe('landing on Cindra', () => {
  it('never lets the ramp down into lava, and leaves plenty of ground to land on', () => {
    let good = 0;
    let hot = 0;
    for (let i = 0; i < 1500; i++) {
      const y = 1 - (2 * (i + 0.5)) / 1500;
      const a = i * 2.39996;
      const s = Math.sqrt(1 - y * y);
      const n: Vec3 = [s * Math.cos(a), y, s * Math.sin(a)];
      const { stand, why } = landingAt(n, unit([-n[1], n[0], 0]), [], WORLDS.cindra);
      if (why === 'hot') hot++;
      if (why) continue;
      good++;
      for (const x of [-1, 0, 1]) for (const z of [0, 1.5]) {
        expect(isCindraLava(unit(shipToEarth(stand.pose, x, 0, STERN_Z + stand.rampLength + z)))).toBe(false);
      }
    }
    expect(hot).toBeGreaterThan(0);
    expect(good).toBeGreaterThan(450);
  });
});

describe('out of the air', () => {
  it('climbs into space by itself, without a jolt, and the floor stays the floor', () => {
    const w = pilot();
    w.add('bea', -3, 12);
    let last = originOf(w.raven.now().pose);
    let up = w.raven.now().pose.up;
    let biggest = 0;
    w.fly(0, 0, 1);
    w.run(40, () => {
      const { pose } = w.raven.now();
      const o = originOf(pose);
      biggest = Math.max(biggest, Math.hypot(o[0] - last[0], o[1] - last[1], o[2] - last[2]) / DT);
      expect(dot(up, pose.up)).toBeGreaterThan(0.9995);
      last = o;
      up = pose.up;
      // The climb is let go of once, or it would not tip her.
      if (w.raven.inSpace()) { w.fly(0, 0, 0); w.fly(1, 1, 1); }
    });
    expect(w.raven.inSpace()).toBe(true);
    expect(biggest).toBeLessThan(SPACE_MAX * 1.2);
    // Rolled and tipped about, and still standing where they stood.
    expect(dot(w.raven.now().pose.up, unit(originOf(w.raven.now().pose)))).toBeLessThan(0.95);
    const at = w.where('bea');
    expect(at.x).toBeCloseTo(-3, 3);
    expect(at.y).toBeCloseTo(0, 3);
    expect(at.z).toBeCloseTo(12, 3);
    expect(w.where('ann').z).toBeCloseTo(HELM.z, 3);
  });

  it('does not loop on the key that carried her up, and tips her nose once it is pressed again', () => {
    const w = pilot();
    const rise = () => dot(w.raven.now().pose.heading, unit(originOf(w.raven.now().pose)));
    w.fly(0, 0, 1);
    for (let i = 0; i < 60 && !w.raven.inSpace(); i++) w.run(1);
    expect(w.raven.inSpace()).toBe(true);
    w.run(6, () => w.fly(0, 0, 1));
    expect(Math.abs(rise())).toBeLessThan(0.05);
    w.fly(0, 0, 0);
    w.run(DT);
    w.fly(0, 0, 1);
    w.run(2);
    expect(rise()).toBeGreaterThan(0.5);
  });

  it('brakes to a stop, and goes astern only when told again', () => {
    const w = inSpace();
    w.fly(1, 0, 0);
    w.run(3);
    expect(w.raven.readout().speed).toBeGreaterThan(10);
    w.run(12, () => w.fly(-1, 0, 0));
    expect(w.raven.readout().speed).toBeCloseTo(0, 3);
    w.fly(0, 0, 0);
    w.run(DT);
    w.fly(-1, 0, 0);
    w.run(1);
    expect(w.raven.presence()!.rv!.v).toBeLessThan(-5);
  });

  it('keeps her speed when the pilot lets go of the stick, brakes when told, and stops when the seat is empty', () => {
    const w = inSpace();
    w.run(20, () => { const a = w.aim('moon'); w.fly(1, a.turn, a.lift); });
    w.fly(0, 0, 0);
    w.run(1);
    const { speed } = w.raven.readout();
    expect(speed).toBeGreaterThan(60);
    w.run(4);
    expect(w.raven.readout().speed).toBeCloseTo(speed, 0);
    w.fly(-1, 0, 0);
    w.run(4);
    expect(w.raven.readout().speed).toBeLessThan(speed - 30);
    w.raven.leaveControls(w.now);
    w.run(14);
    expect(w.raven.readout().speed).toBe(0);
  });

  it.each([[80, false], [157, true]] as const)('keeps neutral throttle and respects the approach cap at lunar start %i', (phase, braking) => {
    const w = inSpace('ann', HOURS[phase].t);
    w.run(20, () => { const a = w.aim('moon'); w.fly(1, a.turn, a.lift); });
    w.fly(0, 0, 0);
    w.run(1);
    const before = w.raven.presence()!.rv!;
    const firstSpeed = w.raven.readout().speed;
    expect(w.raven.world()).toBe(WORLDS.earth);
    expect(w.raven.inSpace()).toBe(true);
    expect(firstSpeed).toBeGreaterThan(60);
    let nearest = before.r;
    w.run(4, () => {
      const motion = w.raven.presence()!.rv!;
      nearest = Math.min(nearest, motion.r);
      expect(w.raven.world()).toBe(WORLDS.earth);
      expect(w.raven.inSpace()).toBe(true);
    });
    const after = w.raven.presence()!.rv!;
    const finalSpeed = w.raven.readout().speed;
    // The command may only fall as the documented approach cap drops: 0.15 m/s per metre.
    const cap = Math.max(SPEED_MAX, Math.min(SPACE_MAX,
      SPEED_MAX + (Math.min(nearest, after.r) - EARTH_RADIUS - WORLDS.earth.level) * 0.15));
    expect(after.v).toBeCloseTo(Math.min(before.v, cap), 3);
    if (braking) expect(after.v).toBeLessThan(before.v);
    else expect(after.v).toBe(before.v);
    // Real velocity aligns with the commanded heading/speed rather than stopping instantly.
    expect(Math.abs(finalSpeed - after.v)).toBeLessThan(Math.abs(firstSpeed - before.v));
  });

  it('lets you walk about her in space on her own floor, inside her own walls', () => {
    const w = inSpace();
    w.run(20, () => { const a = w.aim('moon'); w.fly(1, a.turn, a.lift); });
    w.run(3, () => w.fly(0, 0.8, 0.8));
    expect(w.raven.inSpace()).toBe(true);
    w.fly(0, 0, 0);
    w.add('bea', 0, 2);
    w.run(0.5, undefined, true);
    expect(w.physics.getBody('bea')!.footing?.id).toBe('the-raven');
    const basis = () => {
      const { pose } = w.raven.now();
      const o = getEarthPose();
      const dir = (v: Vec3) => { const a = earthLocalToWorld(v, o); const b = earthLocalToWorld([0, 0, 0], o); return [a[0] - b[0], a[1] - b[1], a[2] - b[2]] as Vec3; };
      return { up: dir(pose.up), forward: dir(pose.heading), right: dir(pose.starboard) };
    };
    // Aft, down the corridor, to the shut stern: never through it.
    w.run(6, () => w.physics.setIntent('bea', { fwd: -1, right: 0, yaw: 0, basis: basis() }), true);
    let at = w.where('bea');
    expect(at.y).toBeCloseTo(0, 2);
    expect(at.z).toBeGreaterThan(10);
    expect(at.z).toBeLessThan(STERN_Z);
    // A jump comes back down as at home.
    w.physics.setIntent('bea', { fwd: 0, right: 0, yaw: 0, basis: basis() });
    expect(w.physics.jump('bea')).toBe(true);
    let top = 0;
    w.run(1.2, () => { top = Math.max(top, w.where('bea').y); }, true);
    at = w.where('bea');
    expect(top).toBeGreaterThan(0.8);
    expect(top).toBeLessThan(1.2);
    expect(at.y).toBeCloseTo(0, 2);
  });
});

describe('the Moon and back', () => {
  it('lands there upright, lets you off to walk in light gravity, and goes home', () => {
    const w = onMoon();
    const landed = w.raven.landed()!;
    expect(landed.world).toBe(WORLDS.moon);
    expect(landed.rampLength).toBeGreaterThan(1);
    expect(w.raven.full()).toBe(false); // a teleporter has no world/altitude restriction
    const { pose } = w.raven.now();
    const moon = moonFrame(getEarthPose());
    const c = toFrame(moon, originOf(pose));
    const off = fromFrame({ ...moon, origin: [0, 0, 0] }, unit(c));
    expect(dot(pose.up, off)).toBeCloseTo(1, 6);

    // Down the ramp and out.
    w.raven.leaveControls(w.now);
    w.move('ann', 0, STERN_Z + landed.rampLength + 4, -landed.rampLength * 0.3 + 0.5);
    w.run(2, undefined, true);
    const b = w.physics.getBody('ann')!;
    expect(b.footing?.id).toBe('moon');
    expect(w.raven.aboard()).toBeNull();
    expect(w.raven.walkingOn()?.id).toBe('moon');
    const height = () => { const p = b.footing!.now; return Math.hypot(...p) - BODY_LIFT_M - MOON_RADIUS - moonGroundAt(unit(p)); };
    expect(height()).toBeCloseTo(0, 2);
    const stood = [...b.footing!.now] as Vec3;
    w.run(3, undefined, true);
    expect(Math.hypot(...b.footing!.now.map((v, i) => v - stood[i]) as Vec3)).toBeLessThan(0.01);
    // A jump goes six times as high as on the Earth, near enough.
    expect(w.physics.jump('ann')).toBe(true);
    let top = 0;
    w.run(6.5, () => { top = Math.max(top, height()); }, true);
    expect(top).toBeCloseTo((JUMP_SPEED * JUMP_SPEED) / (2 * MOON_GRAVITY), 0);
    expect(height()).toBeCloseTo(0, 2);

    // She waits, and does not count you as walked off for good.
    expect(w.raven.canReturn()).toBe(false);
    expect(w.raven.voyage()).not.toBeNull();

    // Back aboard and home.
    w.move('ann', 0, -14.5);
    w.run(0.2);
    expect(w.raven.takeControls(w.now)).toBe(true);
    w.fly(0, 0, 1);
    w.run(25);
    expect(w.raven.inSpace()).toBe(true);
    w.fly(0, 0, 0);
    w.run(300, () => {
      if (!w.raven.inSpace()) { w.fly(0, 0, 0); return; }
      const a = w.aim('earth');
      w.fly(a.off < 0.3 ? 1 : 0, a.turn, a.lift);
    });
    expect(w.raven.inSpace()).toBe(false);
    expect(w.raven.world()).toBe(WORLDS.earth);
    const home = w.raven.now().pose;
    expect(home.origin).toBeUndefined();
    expect(home.deckRadius).toBeGreaterThan(EARTH_RADIUS);
    expect(home.deckRadius).toBeLessThan(EARTH_RADIUS + 300);
  }, 30000);

  // A representative matrix includes both extremes, and four pilots who pick bad ground.
  // Set RAVEN_FULL_LUNAR_MATRIX=1 to exercise every sampled lunar phase.
  const phases = process.env.RAVEN_FULL_LUNAR_MATRIX === '1'
    ? HOURS.map((_, i) => i) : [0, 13, 15, 40, 80, 120, 160, 165, 191, 199];
  it.each(phases)('can land safely from moving-sky phase %i, finding new ground if refused', (phase) => {
    const w = inSpace('ann', HOURS[phase].t);
    const badly = [13, 15, 165, 191].includes(phase);
    approachAndDescend(w, badly);
    expect(w.raven.world()).toBe(WORLDS.moon);
    if (badly) expect(w.raven.landed()).toBeNull();
    if (!w.raven.landed()) {
      expect(w.raven.note()).toBe('steep');
      expect(w.raven.readout().height).toBeGreaterThan(0);
      const refused = w.raven.presence()!.rv!.n;
      expect(recoverSteepLanding(w)).toBeGreaterThan(0);
      const landed = w.raven.presence()!.rv!.n;
      expect(Math.hypot(...landed.map((v, i) => v - refused[i])) * MOON_RADIUS).toBeGreaterThan(10);
    }
    expect(w.raven.landed()?.world).toBe(WORLDS.moon);
    expect(w.raven.landed()!.rampLength).toBeGreaterThan(1);
  }, 30000);

  it('is in the same place for a friend all the way, and carries them', () => {
    const a = inSpace('ann');
    const b = new World('bob');
    const post: { at: number; raw: unknown }[] = [];
    let next = 0;
    let worst = 0;
    let last: Vec3 | null = null;
    let jump = 0;
    b.raven.hear(JSON.parse(JSON.stringify(a.raven.presence())), b.now, 'ann');
    b.raven.tick(b.physics, DT, b.now);
    b.add('bob', 1, 3);
    a.run(150, () => {
      if (a.raven.inSpace()) { const t = a.aim('moon'); a.fly(t.off < 0.3 ? 1 : 0, t.turn, t.lift); }
      if (a.now >= next) { next = a.now + 0.33; post.push({ at: a.now + 0.15, raw: JSON.parse(JSON.stringify(a.raven.presence())) }); }
      while (post.length && post[0].at <= a.now) b.raven.hear(post.shift()!.raw, a.now, 'ann');
      b.now = a.now;
      b.raven.tick(b.physics, DT, b.now);
      const p = originOf(a.raven.now().pose);
      const q = originOf(b.raven.now().pose);
      // The farther from everything the faster she goes, and the less a little way matters.
      if (a.now > START + 60) worst = Math.max(worst, Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) - clear(a) * 0.01);
      if (last) jump = Math.max(jump, Math.hypot(q[0] - last[0], q[1] - last[1], q[2] - last[2]) / DT - clear(a) * 0.3);
      last = q;
    });
    expect(a.raven.world().id).toBe('moon');
    expect(b.raven.world().id).toBe('moon');
    expect(worst).toBeLessThan(8);
    expect(jump).toBeLessThan(SPACE_MAX * 1.8);
    expect(b.where('bob').x).toBeCloseTo(1, 2);
    expect(b.where('bob').z).toBeCloseTo(3, 2);
  }, 30000);

  it('shows the way round when the Earth stands between, and it leads there', () => {
    const w = inSpace('ann', MOON_DOWN);
    const look = () => sightOf(w.raven.now().pose, WORLDS.moon);
    expect(look().behind).toBe('the Earth');
    expect(saySight('The Moon', look())).toMatch(/^The Moon: \d+\.\d km, round the Earth, /);
    const from = w.now;
    let there = 0;
    let level = 0;
    w.run(400, () => {
      if (there) return;
      if (w.raven.world().id === 'moon') { there = w.now - from; return; }
      if (!w.raven.inSpace()) level += DT;
      const a = w.aim('moon');
      w.fly(a.off < 0.3 ? 1 : 0, a.turn, a.lift);
    });
    expect(look().behind).toBeUndefined();
    expect(there).toBeGreaterThan(60);
    expect(there).toBeLessThan(300);
    expect(level).toBe(0); // never sank back into the air on the way
  }, 30000);

  it('draws a friend where they walk on the Moon', () => {
    const w = new World('ann');
    const n = unit([0.3, 0.8, -0.2]);
    const r = MOON_RADIUS + moonGroundAt(n) + BODY_LIFT_M;
    const at = w.raven.hear({ rm: [n[0] * r, n[1] * r, n[2] * r] }, w.now, 'bob')!;
    const p = worldToEarthLocal(at, getEarthPose());
    expect(footingAt(p)?.id).toBe('moon');
    expect(decodeWalk('moon', [0, 0, 0])).toBeNull();
    expect(decodeWalk('moon', [MOON_RADIUS, 0, 'x'])).toBeNull();
  });

  it('stays while anyone walks on the Moon beside her, and flies home once nobody is there', () => {
    const w = onMoon();
    w.raven.leaveControls(w.now);
    const { rampLength } = w.raven.landed()!;
    w.move('ann', 0, STERN_Z + rampLength + 4, -rampLength * 0.3 + 0.5);
    w.run(1, undefined, true);
    w.run(1500, undefined, false);
    expect(w.raven.voyage()).not.toBeNull();
    w.physics.removeBody('ann');
    w.run(1300);
    expect(w.raven.voyage()).toBeNull();
    expect(w.raven.now()).toBe(berth);
  }, 60000);
});

describe('the tavern teleporter on a moving world', () => {
  for (const where of ['Earth airborne', 'deep space', 'on the Moon'] as const) {
    it(`takes you to the village pub and back ${where}, on the same voyage`, () => {
      const w = where === 'on the Moon' ? onMoon()
        : where === 'deep space' ? inSpace() : pilot();
      if (where === 'Earth airborne') {
        w.fly(0, 0, 1); w.run(7); w.fly(0, 0, 0); w.run(1);
        expect(w.raven.landed()).toBeNull();
        expect(w.raven.inSpace()).toBe(false);
      } else if (where === 'deep space') {
        w.run(3, () => w.fly(0.7, 0.4, 0.2));
        expect(w.raven.inSpace()).toBe(true);
      } else {
        expect(w.raven.landed()?.world).toBe(WORLDS.moon);
      }
      offs.push(registerDeckSurface(ravenDeck(w.raven.now)));
      const since = w.raven.voyage();
      expect(since).not.toBeNull();
      w.raven.leaveControls(w.now);
      w.move('ann', TAVERN_LANDING.x, TAVERN_LANDING.z, 0);
      w.run(0.2, undefined, true);
      // Use the real physics listener ordering in RavenLayer, rather than an
      // immediate fake placement: ship moves first, then the one-shot door.
      vi.spyOn(physicsModule, 'getBrainPhysics').mockReturnValue(w.physics);
      vi.spyOn(flightModule, 'getRaven').mockReturnValue(w.raven);
      const off = w.physics.subscribe(() => w.raven.tick(w.physics, DT, w.now));
      offs.push(off);
      const tick = () => {
        w.now += DT;
        turnClock(w.now, w);
        (w.physics as unknown as { tick(): void }).tick();
      };
      const body = w.physics.getBody('ann')!;
      // For space/Moon, the existing ship footing must be replaced at the door.
      if (where !== 'Earth airborne') expect(body.footing?.id).toBe('the-raven');
      expect(goToTavern('ann')).toBeNull();
      tick();
      const pub = pubLandingPos();
      expect(Math.hypot(...body.pos.map((v, i) => v - pub[i]))).toBeLessThan(0.01);
      expect(body.prevPos).toEqual(body.pos);
      expect(body.footing).toBeUndefined();
      expect(body.vel).toEqual([0, 0, 0]);
      const drawn = w.physics.getBodyRenderPos('ann', performance.now())!;
      expect(Math.hypot(...drawn.map((v, i) => v - pub[i]))).toBeLessThan(0.01);
      expect(w.raven.aboard()).toBeNull();
      expect(w.raven.walkingOn()).toBeNull();
      expect(w.raven.viewTurn([1, 0, 0], [0, 0, 1]).face).toBe(INTO_THE_PUB);

      tick();
      expect(w.raven.aboard()).toBeNull();
      expect(w.raven.voyage()).toBe(since);
      expect(boardFromTavern()).toBeNull();
      tick();
      // The new footing and both interpolation tracks are correct on the
      // first rendered frame, before another physics step can repair them.
      expect(w.raven.aboard()).toMatchObject({ x: TAVERN_LANDING.x, z: TAVERN_LANDING.z });
      expect(body.footing?.id).toBe(where === 'Earth airborne' ? undefined : 'the-raven');
      if (where !== 'Earth airborne') expect(body.footing?.now).toEqual([
        TAVERN_LANDING.x, BODY_LIFT_M, TAVERN_LANDING.z,
      ]);
      expect(body.prevPos).toEqual(body.pos);
      expect(w.raven.viewTurn([1, 0, 0], [0, 0, 1]).face).not.toBeNull();

      for (let i = 0; i < 30; i++) tick();
      expect(w.raven.voyage()).toBe(since);
      expect(w.raven.aboard()).not.toBeNull();
      expect(w.raven.aboard()!.x).toBeCloseTo(TAVERN_LANDING.x, 1);
      expect(w.raven.aboard()!.z).toBeCloseTo(TAVERN_LANDING.z, 1);
      if (where !== 'Earth airborne') expect(body.footing?.id).toBe('the-raven');
    }, 30000);
  }

  it('refuses the eighth late boarder, including a simultaneous arrival or delayed peer update', () => {
    const w = inSpace();
    const since = w.raven.voyage();
    w.raven.leaveControls(w.now);
    w.move('ann', TAVERN_LANDING.x, TAVERN_LANDING.z);
    w.run(DT, undefined, true);
    for (let i = 0; i < 6; i++) w.add(`peer-p${i}`, 0, i - 5);
    w.run(DT);
    vi.spyOn(physicsModule, 'getBrainPhysics').mockReturnValue(w.physics);
    vi.spyOn(flightModule, 'getRaven').mockReturnValue(w.raven);
    offs.push(w.physics.subscribe(() => w.raven.tick(w.physics, DT, w.now)));
    const tick = () => {
      w.now += DT;
      turnClock(w.now, w);
      (w.physics as unknown as { tick(): void }).tick();
    };
    expect(goToTavern('ann')).toBeNull();
    tick(); tick();
    const body = w.physics.getBody('ann')!;
    const stillInPub = () => {
      const pub = pubLandingPos();
      expect(Math.hypot(...body.pos.map((v, i) => v - pub[i]))).toBeLessThan(0.1);
      expect(body.footing).toBeUndefined();
      expect(w.raven.aboard()).toBeNull();
    };
    stillInPub();
    // One last place when they use the door; a peer takes it before the
    // next physics step. The player remains in the pub and gets a reason.
    const refused = vi.fn();
    expect(boardFromTavern(refused)).toBeNull();
    w.add('peer-p6', 0, 2);
    tick();
    expect(refused).toHaveBeenCalledWith(expect.stringContaining('seven'));
    stillInPub();
    expect(boardFromTavern()).toMatch(/seven/);
    // Later the place frees, then a delayed remote pose proves someone else
    // had already arrived. Return the late boarder to the pub, not to space.
    w.physics.removeBody('peer-p6');
    tick();
    expect(boardFromTavern()).toBeNull();
    tick();
    expect(w.raven.aboard()).not.toBeNull();
    w.add('peer-p6', 0, 2);
    tick();
    expect(w.raven.turnedAway()).toBe(1);
    stillInPub();
    expect(w.raven.voyage()).toBe(since);
  }, 30000);
});

describe('outside on a rope', () => {
  /** Ann flies her out; Bob goes out of the back door. Each hears the other three times a second. */
  function crew() {
    const a = inSpace();
    const b = new World('bob');
    const tell = () => {
      for (const [from, to, id] of [[a, b, 'ann'], [b, a, 'bob']] as const) {
        const at = to.raven.hear(JSON.parse(JSON.stringify(from.raven.presence() ?? null)), to.now, id);
        if (!at) continue;
        if (!to.physics.getBody(`peer-${id}`)) to.add(`peer-${id}`, 0, 0);
        to.physics.getBody(`peer-${id}`)!.pos = [...at];
      }
    };
    const both = (seconds: number) => {
      for (let i = 0; i < Math.round(seconds / DT); i++) {
        if (i % 20 === 0) tell();
        const now = a.now + DT;
        turnClock(now);
        for (const w of [a, b]) { w.now = now; w.raven.tick(w.physics, DT, now); }
      }
    };
    both(0.5);
    b.add('bob', 2, 12.8);
    both(1);
    expect(b.raven.aboard()).not.toBeNull();
    return { a, b, both };
  }

  it('is still aboard: carried along, seen by the crew, and hauled back in', () => {
    const { a, b, both } = crew();
    expect(b.raven.goOutside(b.physics)).toBe(true);
    both(5);
    expect(b.raven.onRope()).toBe(true);
    expect(b.raven.goOutside(b.physics)).toBe(false);
    expect(b.raven.takeControls(b.now)).toBe(false);
    expect(b.where('bob').z).toBeGreaterThan(STERN_Z + 5);
    // Ann turns and speeds away with him: he stays where he is behind her.
    const was = b.where('bob');
    a.fly(1, 0.6, 0.4);
    both(6);
    const is = b.where('bob');
    expect(Math.hypot(is.x - was.x, is.y - was.y, is.z - was.z)).toBeLessThan(2);
    expect(a.raven.crew.aboard().map((m) => m.id).sort()).toEqual(['ann', 'bob']);
    expect(b.raven.crew.aboard()).toHaveLength(2);
    expect(a.raven.outside().map((p) => p.id)).toEqual(['peer-bob']);
    const seen = a.where('peer-bob');
    expect(Math.hypot(seen.x - is.x, seen.y - is.y, seen.z - is.z)).toBeLessThan(0.5);
    b.raven.haul(true);
    both(6);
    expect(b.raven.onRope()).toBe(false);
    expect(b.where('bob').z).toBeLessThan(STERN_Z);
    expect(b.where('bob').y).toBeCloseTo(0, 1);
    expect(a.raven.outside()).toHaveLength(0);
  });

  it('brings you in by itself when she leaves space, and is only for space', () => {
    const { a, b, both } = crew();
    expect(b.raven.goOutside(b.physics)).toBe(true);
    for (let i = 0; i < 240 && a.raven.inSpace(); i++) {
      const to = a.aim('earth');
      a.fly(to.off < 0.3 ? 1 : 0, to.turn, to.lift);
      both(0.25);
      if (b.raven.inSpace()) expect(b.raven.onRope()).toBe(true);
    }
    expect(a.raven.inSpace()).toBe(false);
    both(1);
    expect(b.raven.inSpace()).toBe(false);
    expect(b.raven.onRope()).toBe(false);
    expect(b.raven.aboard()).not.toBeNull();
    expect(b.where('bob').z).toBeLessThan(STERN_Z);
    expect(b.raven.goOutside(b.physics)).toBe(false);
  });

  it('floats you the way you look, under the game’s own physics, wherever the Earth is', () => {
    const w = inSpace();
    w.raven.leaveControls(w.now);
    w.move('ann', 2, 12.8);
    w.run(1, undefined, true);
    expect(w.raven.goOutside(w.physics)).toBe(true);
    w.run(4, undefined, true);
    const from = w.where('ann');
    w.raven.setGaze([0, 1, 0], [1, 0, 0]);
    const { up, starboard, heading } = w.raven.now().pose;
    w.physics.setIntent('ann', { fwd: 1, right: 0, yaw: 0, basis: { up, forward: heading, right: starboard } });
    w.run(3, undefined, true);
    expect(w.physics.getBody('ann')!.footing?.id).toBe('raven-rope');
    expect(w.where('ann').y - from.y).toBeGreaterThan(3);
    expect(Math.abs(w.where('ann').x - from.x)).toBeLessThan(1);
    // Taken elsewhere, the rope lets go.
    w.physics.getBody('ann')!.footing = undefined;
    w.move('ann', 0, 500);
    w.run(DT);
    expect(w.raven.onRope()).toBe(false);
  });
});

describe('word of her in space', () => {
  it('believes nothing impossible', () => {
    const good = { e: 5, b: 'ann', m: 1, n: [0, 1, 0], h: [1, 0, 0], r: 6000, v: 60, c: 0, w: 0, l: 0, t: 10, s: 1, f: { u: [0, 1, 0], d: [60, 0, 0], q: 0 } };
    expect(decodeRaven(good, 20)).not.toBeNull();
    expect(decodeRaven({ ...good, r: 900, k: 'm' }, 20)).not.toBeNull();
    for (const bad of [
      { f: { u: [1, 0, 0], d: [0, 0, 0], q: 0 } }, { f: { u: [0, 1, 0], d: [9e9, 0, 0], q: 0 } }, { f: 7 }, { f: { u: [0, 1, 0], d: [0, 0, 0], q: 50 } },
      { r: 9e5 }, { r: 6000, k: 'm' }, { f: undefined }, { i: [99, 0, 0] },
    ]) expect(decodeRaven({ ...good, ...bad }, 20), JSON.stringify(bad)).toBeNull();
  });

  it('keeps her place from the Earth when an older version saved or sent it from the Sun', () => {
    const t = 31_500_000;
    const { center, sun } = recordPoseAt(t);
    const place: Vec3 = [9000, -12_000, 4000];
    const fromSun = place.map((v, i) => v - (sun[i] - center[i])) as Vec3;
    const old = { e: 5, b: 'ann', m: 0, n: unit(fromSun), h: [1, 0, 0], r: Math.hypot(...fromSun), v: 0, c: 0, w: 0, l: 0, t, s: 1, k: 's', f: { u: [0, 1, 0], d: [0, 0, 0], q: 0 } };
    const now = decodeRaven(old, t + 1)!;
    expect(now.k).toBe('x');
    now.n.forEach((v, i) => expect(v * now.r).toBeCloseTo(place[i], 4));
    // Passed on, it is not moved again.
    expect(decodeRaven(JSON.parse(JSON.stringify(now)), t + 1)!.r).toBeCloseTo(now.r, 6);
    expect(decodeRaven({ ...old, r: 9e5 }, t + 1)).toBeNull();
  });

  it('is never far from a day: the trip there takes a few minutes', () => {
    const w = inSpace();
    const from = w.now;
    w.run(240, () => {
      if (!w.raven.inSpace()) return;
      const a = w.aim('moon');
      w.fly(a.off < 0.3 ? 1 : 0, a.turn, a.lift);
      if (w.raven.world().id === 'moon' && !arrived) arrived = w.now;
    });
    expect(arrived - from).toBeLessThan(180);
    expect(arrived - from).toBeLessThan(GAME_DAY_SECONDS / 24);
  }, 30000);
});
let arrived = 0;

describe('the planets', () => {
  it('she can be told of wherever she may land, down to the lowest ground', () => {
    const wire = { e: 1, b: 'pilot', m: 0, v: 0, c: 0, w: 0, l: 0, t: 1, s: 1 };
    let low = Infinity;
    for (const id of PLANET_IDS) {
      for (let i = 0; i < 600; i++) {
        const y = 1 - (2 * (i + 0.5)) / 600;
        const s = Math.sqrt(1 - y * y);
        const n: Vec3 = [s * Math.cos(i * 2.4), y, s * Math.sin(i * 2.4)];
        const l = Math.hypot(n[0], n[2]);
        const h: Vec3 = [-n[2] / l, 0, n[0] / l];
        const { stand, why } = landingAt(n, h, [], WORLDS[id]);
        if (why) continue;
        const r = stand.pose.deckRadius;
        low = Math.min(low, r - WORLDS[id].radius);
        expect(decodeRaven({ ...wire, n, h, r, k: id }, 20), `${id} ${n}`).not.toBeNull();
      }
    }
    expect(low).toBeLessThan(-10);
  });

  it.each(PLANET_IDS)('%s: she flies there, lands upright, lets you walk in its own gravity, and goes home', (id) => {
    const w = inSpace();
    let top = 0;
    let quiet = 0;
    let last = originOf(w.raven.now().pose);
    let toDeep: Vec3 | null = null;
    const watch = w.raven.tick.bind(w.raven);
    // Seen against the stars, she never jumps as she passes from one world's keeping to the next's.
    w.raven.tick = (...args) => {
      watch(...args);
      top = Math.max(top, w.raven.readout().speed);
      const stars = toFrame(frameOf('space'), originOf(w.raven.now().pose));
      if (toDeep) quiet = Math.max(quiet, Math.hypot(...stars.map((v, i) => v - toDeep![i]) as Vec3) / DT);
      toDeep = stars;
      last = originOf(w.raven.now().pose);
    };
    flyTo(w, id);
    expect(last.every(Number.isFinite)).toBe(true);
    const landed = w.raven.landed()!;
    expect(landed?.world).toBe(WORLDS[id]);
    expect(top).toBeGreaterThan(SPACE_MAX * 2);
    expect(top).toBeLessThanOrEqual(DEEP_MAX * 1.05);
    expect(quiet).toBeLessThan(DEEP_MAX * 1.1);
    w.raven.tick = watch;

    const p = PLANETS[id];
    w.raven.leaveControls(w.now);
    w.move('ann', 0, STERN_Z + landed.rampLength + 4, -landed.rampLength * 0.3 + 0.5);
    w.run(2, undefined, true);
    const b = w.physics.getBody('ann')!;
    expect(b.footing?.id).toBe(id);
    expect(w.raven.aboard()).toBeNull();
    expect(w.raven.walkingOn()).toBe(WORLDS[id]);
    const height = () => { const q = b.footing!.now; return Math.hypot(...q) - BODY_LIFT_M - p.radius - p.globe.groundAt(unit(q)); };
    expect(height()).toBeCloseTo(0, 2);
    // The planet turns under the stars, and you with it.
    const stood = [...b.footing!.now] as Vec3;
    const inStars = () => {
      const from = (q: Vec3) => toFrame(frameOf('space'), q);
      const [me, middle] = [from(worldToEarthLocal(b.pos, getEarthPose())), from(WORLDS[id].frame().origin)];
      return me.map((v, i) => v - middle[i]) as Vec3;
    };
    const was = inStars();
    w.run(3, undefined, true);
    expect(Math.hypot(...b.footing!.now.map((v, i) => v - stood[i]) as Vec3)).toBeLessThan(0.01);
    const round = Math.hypot(stood[0], stood[2]);
    expect(Math.hypot(...inStars().map((v, i) => v - was[i]) as Vec3)).toBeCloseTo((round * Math.PI * 2 * 3) / p.day, 0);
    // How high you jump is what its mass allows.
    expect(w.physics.jump('ann')).toBe(true);
    let high = 0;
    w.run(6.5, () => { high = Math.max(high, height()); }, true);
    const jump = (JUMP_SPEED * JUMP_SPEED) / (2 * pullAt(p, stood));
    expect(Math.abs(high - jump)).toBeLessThan(jump * 0.06);
    expect(height()).toBeCloseTo(0, 2);
    expect(w.raven.canReturn()).toBe(false);
    expect(w.raven.voyage()).not.toBeNull();

    // A friend at home draws you on the planet.
    const seen = new World('bob').raven.hear(JSON.parse(JSON.stringify(w.raven.presence())), w.now, 'ann')!;
    expect(Math.hypot(...seen.map((v, i) => v - b.pos[i]) as Vec3)).toBeLessThan(0.01);

    w.move('ann', 0, -14.5);
    w.run(0.2);
    expect(w.raven.takeControls(w.now)).toBe(true);
    w.fly(0, 0, 1);
    w.run(30);
    expect(w.raven.inSpace()).toBe(true);
    w.fly(0, 0, 0);
    w.run(700, () => {
      // Skimming the world she left on the way round it: up and out of its air again.
      if (!w.raven.inSpace()) { w.fly(0, 0, w.raven.world().id === id ? 1 : 0); return; }
      const a = w.aim('earth');
      w.fly(a.off < 0.3 ? 1 : 0, a.turn, a.lift);
    });
    expect(w.raven.inSpace()).toBe(false);
    expect(w.raven.world()).toBe(WORLDS.earth);
  }, 60000);

  it('Cindra’s lava takes you off the voyage and to the pub, and she does not have you back aboard', () => {
    const w = inSpace();
    flyTo(w, 'cindra');
    const landed = w.raven.landed()!;
    w.raven.leaveControls(w.now);
    w.move('ann', 0, STERN_Z + landed.rampLength + 4, -landed.rampLength * 0.3 + 0.5);
    w.run(2, undefined, true);
    expect(w.raven.walkingOn()).toBe(WORLDS.cindra);
    vi.spyOn(physicsModule, 'getBrainPhysics').mockReturnValue(w.physics);
    vi.spyOn(flightModule, 'getRaven').mockReturnValue(w.raven);
    carryToPub('ann');
    w.run(3, undefined, true);
    expect(w.raven.aboard()).toBeNull();
    expect(w.raven.canReturn()).toBe(false);
    const b = w.physics.getBody('ann')!;
    expect(b.footing).toBeUndefined();
    expect(Math.hypot(...b.pos.map((v, i) => v - pubLandingPos()[i]))).toBeLessThan(0.5);
    expect(boardFromTavern()).toBeNull();
  });

  it('keep a friend and the whole crew together all the way out', () => {
    const a = inSpace('ann');
    const b = new World('bob');
    const post: { at: number; raw: unknown }[] = [];
    let next = 0;
    let worst = 0;
    b.raven.hear(JSON.parse(JSON.stringify(a.raven.presence())), b.now, 'ann');
    b.raven.tick(b.physics, DT, b.now);
    b.add('bob', 1, 3);
    /** Where Bob had her a tick ago: Ann's ship has not had this one yet. */
    let had: Vec3 | null = null;
    const seen = new Set<string>();
    a.run(700, () => {
      if (a.raven.inSpace()) { const t = a.aim('cindra'); a.fly(t.off < 0.3 ? 1 : 0, t.turn, t.lift); } else a.fly(0, 0, 0);
      if (a.now >= next) { next = a.now + 0.33; post.push({ at: a.now + 0.15, raw: JSON.parse(JSON.stringify(a.raven.presence())) }); }
      while (post.length && post[0].at <= a.now) {
        const raw = post.shift()!.raw as { rv: { k?: string } };
        seen.add(raw.rv.k ?? 'earth');
        b.raven.hear(raw, a.now, 'ann');
      }
      b.now = a.now;
      b.raven.tick(b.physics, DT, b.now);
      const [p, q] = [originOf(a.raven.now().pose), originOf(b.raven.now().pose)];
      if (had && a.now > START + 60) worst = Math.max(worst, Math.hypot(p[0] - had[0], p[1] - had[1], p[2] - had[2]) - clear(a) * 0.01);
      had = q;
    });
    expect([...seen]).toEqual(['earth', 'x', 'cindra']);
    expect(b.raven.world().id).toBe('cindra');
    expect(worst).toBeLessThan(15);
    expect(b.where('bob').x).toBeCloseTo(1, 2);
    expect(b.where('bob').z).toBeCloseTo(3, 2);
  }, 30000);

  it('keep a crewmate aboard whose news comes between a step and the next, as it does in every frame', () => {
    const w = inSpace();
    const fly = () => { const t = w.aim('cindra'); w.fly(t.off < 0.3 ? 1 : 0, t.turn, t.lift); };
    w.run(200, fly);
    expect(clear(w)).toBeGreaterThan(100_000);
    w.physics.addBody({ id: 'peer-bob', kind: 'avatar', pos: [0, 0, 0], vel: [0, 0, 0], mass: 0, trust: 1, kinematic: true, meta: { attachedTo: 'earth-surface', peerId: 'bob' } } as Body);
    const bob = w.physics.getBody('peer-bob')!;
    const step = () => { (w.physics as unknown as { tick(): void }).tick(); w.raven.tick(w.physics, DT, w.now); };
    step();
    for (let i = 0; i < 60; i++) {
      // The scene pins the next frame after the step, and then the news comes in.
      w.now += DT;
      setEarthPoseTime(w.now);
      if (i % 20 === 0) bob.pos = w.raven.hear({ rd: { x: 1, y: 0, z: 3, j: 1 } }, w.now, 'bob')!;
      fly();
      step();
      expect(w.raven.crew.aboard().map((m) => m.id)).toEqual(['bob', 'ann']);
      expect(bob.footing?.id).toBe('the-raven');
      const seen = w.where('peer-bob');
      expect(Math.hypot(seen.x - 1, seen.y, seen.z - 3)).toBeLessThan(0.01);
    }
  }, 30000);

  it('draw a friend on the ground of a planet when their news comes between steps', () => {
    const w = new World('ann');
    w.run(DT);
    const n = unit([0.3, 0.8, -0.2]);
    const r = PLANETS.verdane.radius + PLANETS.verdane.globe.groundAt(n) + BODY_LIFT_M;
    w.physics.addBody({ id: 'peer-bob', kind: 'avatar', pos: [0, 0, 0], vel: [0, 0, 0], mass: 0, trust: 1, kinematic: true, meta: { attachedTo: 'earth-surface', peerId: 'bob' } } as Body);
    const bob = w.physics.getBody('peer-bob')!;
    const step = () => { (w.physics as unknown as { tick(): void }).tick(); w.raven.tick(w.physics, DT, w.now); };
    step();
    w.now += DT;
    setEarthPoseTime(w.now);
    bob.pos = w.raven.hear({ rw: { k: 'verdane', p: n.map((v) => v * r) } }, w.now, 'bob')!;
    step();
    expect(bob.footing?.id).toBe('verdane');
    expect(Math.hypot(...bob.footing!.now.map((v, i) => v - n[i] * r))).toBeLessThan(0.01);
  });

  it('leaves you free to fly on where there is nothing, as far as the edge', () => {
    const w = inSpace();
    const away = () => Math.hypot(...toFrame(frameOf('space'), originOf(w.raven.now().pose)));
    // Straight up out of the plane the planets keep to.
    w.run(700, () => {
      const { pose } = w.raven.now();
      const f = frameOf('space');
      const up = fromFrame({ ...f, origin: [0, 0, 0] }, [0, 1, 0]);
      const k = (v: number) => Math.max(-1, Math.min(1, v * 2.5));
      const [ahead, side, over] = [dot(up, pose.heading), dot(up, pose.starboard), dot(up, pose.up)];
      w.fly(ahead > 0.9 ? 1 : 0, k(Math.atan2(side, ahead)), k(Math.atan2(over, Math.hypot(ahead, side))));
    });
    expect(w.raven.inSpace()).toBe(true);
    expect(w.raven.note()).toBe('edge');
    expect(away()).toBeCloseTo(SPACE_EDGE_M, 0);
    expect(decodeRaven(JSON.parse(JSON.stringify(w.raven.presence()!.rv)), w.now)?.k).toBe('x');
  }, 30000);

  it('tells the way through one frame from the way through another', () => {
    setEarthPoseTime(START);
    // Standing still on the turning ground of Verdane is moving among the stars.
    const p: Vec3 = [PLANETS.verdane.radius, 0, 0];
    expect(Math.hypot(...wayIn('verdane', 'space', p, [0, 0, 0]))).toBeGreaterThan((PLANETS.verdane.radius * Math.PI * 2) / PLANETS.verdane.day);
    const there = wayIn('verdane', 'earth', p, [3, 4, 5]);
    const at = fromFrame(planetFrame('verdane'), p);
    wayIn('earth', 'verdane', at, there).forEach((v, i) => expect(v).toBeCloseTo([3, 4, 5][i], 3));
  });

  it('refuses a walker or a ship that is nowhere', () => {
    expect(decodeWalk('nivara', [PLANETS.nivara.radius + 1, 0, 0])).toEqual({ world: 'nivara', at: [PLANETS.nivara.radius + 1, 0, 0] });
    expect(decodeWalk('nivara', [0, 0, 0])).toBeNull();
    expect(decodeWalk('earth', [EARTH_RADIUS, 0, 0])).toBeNull();
    expect(decodeWalk('pluto', [600, 0, 0])).toBeNull();
    const w = inSpace();
    const wire = w.raven.presence()!.rv!;
    expect(decodeRaven({ ...wire, k: 'pluto' }, w.now)).toBeNull();
    expect(decodeRaven({ ...wire, k: 'x', r: SPACE_EDGE_M * 2 }, w.now)).toBeNull();
  });
});
