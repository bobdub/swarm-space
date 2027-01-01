/**
 * flight — The Raven under way: who is flying her, where she is, and carrying
 * everyone aboard. There is one Raven in the world, the same for every player.
 *
 * - Whoever takes the controls simulates her here and sends her state in their
 *   presence (`rv`), about three times a second. Everyone else works out where
 *   she is from it on the shared Earth clock, eased over half a second.
 * - Taking the controls starts a new `e` (epoch, from the shared clock). The
 *   latest epoch wins; in a tie the smaller peer id does. A pilot who goes
 *   silent for PILOT_SILENT_S has let go: she hovers and anyone may take over.
 * - Everyone who knows where she is passes it on, so she outlives her pilot.
 * - Low over a world (`worlds.ts`) she is level. She climbs
 *   over rising ground and treetops by herself, and lands only on dry, fairly
 *   flat ground with room for her.
 * - Higher up is space: she points wherever the pilot turns her and keeps her
 *   speed until told otherwise. From there on she carries her own gravity, so
 *   the floor stays the floor (`shipFooting` in `shipDeck.ts`). Coming down to
 *   a world she slows, and rights herself with it below her.
 * - Near a world she is reckoned in that world's own frame, and goes and turns
 *   with it. Between the Earth and the planets she is reckoned from the Earth
 *   against the stars, and the farther from every world the faster she may go.
 * - With nobody aboard she flies herself home to the berth after a while,
 *   unless her anchor is down (`anchor.ts`) and one of its crew is online.
 * - The pilot can have her fly herself somewhere (`autopilot.ts`): `a` in her
 *   state. The device that set it goes on simulating her with nobody at the
 *   controls. If it falls silent, that of someone else aboard takes over.
 * - Whoever stands aboard moves with her as one rigid piece each physics tick,
 *   so walking about in flight is the same as on the ground. They send where
 *   on her deck they stand (`rd`), and others draw them there.
 * - In space the button by the back door lets you out on a rope
 *   (`spacewalk.ts`). You are still aboard: you keep your place, she takes you
 *   along, and `rd` carries a `t`. You are brought in when she leaves space.
 * - A sleeper is held in their bunk as the pilot is at the controls, in the
 *   air or on the ground, until they get up.
 * - She has seven places (`crew.ts`). An eighth is set down at the foot of the
 *   ramp, or safely back in the tavern if they arrived through the portal or
 *   there is no ramp.
 * - Under way the tavern door is the only way off. Whatever else takes you away
 *   (a reload, another page, a lost connection), you are put back where you stood.
 */
import { recordPoseAt } from '@/lib/brain/recordSky';
import {
  BODY_SHELL_RADIUS, EARTH_RADIUS, FOOT_CUSHION, earthLocalToWorld, getEarthPose, getEarthPoseTime,
  quatRotate, worldPosToLocalNormal, type EarthPose, type Vec3,
} from '@/lib/brain/earth';
import { isCindraLava } from '@/lib/brain/cindraLava';
import { BODY_LIFT_M, fromFrame, toFrame, worldToEarthLocal } from '@/lib/brain/footing';
import { PLANET_REACH_M } from '@/lib/brain/planets';
import { blockAway, blockWorldPos, getBuilderBlockEngine } from '@/lib/brain/builderBlockEngine';
import { groundOver } from '@/lib/brain/worldGround';
import { deckElevationAt } from '@/lib/brain/sea/deckSupport';
import { starboardOf, travel } from '@/lib/brain/sea/dockSite';
import type { UqrcPhysics } from '@/lib/brain/uqrcPhysics';
import { placeBody, type PlacementPhysics } from '@/lib/brain/placeBody';
import { waterLevelAt } from '@/lib/brain/waterLevel';
import { isGhost } from '@/lib/brain/life/lifeStore';
import { BELLY_T, earthToShip, getRavenBerth, originOf, shipToEarth, standAt, type Berth, type ShipPose, type Stand } from './berth';
import { COPILOT_BOOST, CREW_MAX, ENGINEER_BOOST, RavenCrew, type Course, type CrewWire } from './crew';
import { INTO_THE_PUB, pubLandingPos } from './tavernDoorSite';
import { Autopilot, decodeAutoTo, sameTo, type AutoTo, type PilotInput } from './autopilot';
import { CREWLESS_S, STORE_KEY, ShipAnchor, decodeAnchor, lastOnline, type AnchorWire } from './anchor';
import { BobCat, type CatWire } from './bobCat';
import { CrewCalendar, type CalendarWire } from './crewCalendar';
import { CrewTasks, type TasksWire } from './crewTasks';
import { StewPot, type PotWire } from './stewPot';
import { isOnlinePlay } from '@/lib/world/playMode';
import { SUPPLIES, Supplies, type SuppliesWire, type SupplyId } from './supplies';
import { BOW_Z, BUNK_SPOTS, CEILING, HELM, RAMP_HALF, STERN_Z, isInside, type BunkId } from './shipLayout';
import { REBOARD_SPOT, inRopeReach, pushedOff, stepRope, type Rope } from './spacewalk';
import {
  SPACE_EDGE_M, WORLDS, frameOf, isWorld, nearestWorld, realmAt, turnInto, wayIn, worldNamed, type Realm, type World, type WorldId,
} from './worlds';

// ── Wire format ─────────────────────────────────────────────────────

/** Her state, as sent in presence. */
export interface RavenWire {
  /** Epoch: goes up each time someone takes the controls or she goes home. */
  e: number;
  /** Peer id of whoever wrote this state. */
  b: string;
  /** 1 while they are at the controls. */
  m: 0 | 1;
  /** Under her origin (unit normal in her world's frame), and her heading (unit tangent; in space, where she points). */
  n: Vec3;
  h: Vec3;
  /** Her deck's distance from her world's centre (m). */
  r: number;
  /** Speed ahead and climb (m/s), and turn to starboard (rad/s). */
  v: number;
  c: number;
  w: number;
  /** Ramp length on the ground (m); 0 in the air. */
  l: number;
  /** Shared Earth clock now, and when this voyage began (s). */
  t: number;
  s: number;
  /** Back at her berth: the voyage is over. */
  o?: 1;
  /** What she is reckoned from when it is not the turning Earth: the Moon, a planet, or deep space (`worlds.ts`). */
  k?: RealmKey;
  /** Still righting herself: how far she leans from level (rad, about an axis in her world's frame). */
  i?: Vec3;
  /** In space: her own up, where she is really going (m/s), and how fast her nose comes up (rad/s). */
  f?: { u: Vec3; d: Vec3; q: number };
  /** The autopilot is flying her there. */
  a?: AutoTo;
}

/** As sent: older versions know `m`. Deep space was `s` while it was reckoned from the Sun, so they do not take `x` for that. */
type RealmKey = 'm' | 'x' | Exclude<WorldId, 'earth' | 'moon'>;
const realmKey = (r: Realm): RealmKey | undefined => (r === 'earth' ? undefined : r === 'moon' ? 'm' : r === 'space' ? 'x' : r);
const realmOf = (k: unknown): Realm | null =>
  k === undefined ? 'earth' : k === 'm' ? 'moon' : k === 'x' ? 'space' : isWorld(k) && k !== 'earth' && k !== 'moon' ? k : null;

/** Where a player stands aboard, in the ship frame. */
export interface AboardWire { x: number; y: number; z: number; /** Outside, on a rope. */ t?: 1 }

const round = (x: number, d: number) => Math.round(x * d) / d;
const vec = (v: Vec3, d = 1e8): Vec3 => [round(v[0], d), round(v[1], d), round(v[2], d)];
const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const isUnit = (v: unknown): v is Vec3 =>
  Array.isArray(v) && v.length === 3 && v.every(isNum) && Math.abs(Math.hypot(v[0], v[1], v[2]) - 1) < 1e-3;
const within = (x: unknown, low: number, high: number): x is number => isNum(x) && x >= low && x <= high;

/** No world's ground lies further than this under its mean radius (m) where someone can stand or land. */
const LOWEST_M = 30;

/** Level she is never higher than this (m) over a world: on autopilot she stays level over the Earth's highest peak. */
const LEVEL_TOP_M = 450;

/** Room for the epoch and clock of a peer whose clock runs a little ahead (s). */
const AHEAD_S = 10;

/** Deep space as versions before gravity moved the sky saved and sent it: from the Sun as it stood then. She keeps her place from the Earth. */
function fromOldSpace(o: Record<string, unknown>): Record<string, unknown> | null {
  if (!isUnit(o.n) || !within(o.r, 0, OLD_EDGE_M) || !isNum(o.t)) return null;
  const { center, sun } = recordPoseAt(o.t);
  const at = plus(scale(o.n, o.r), [sun[0] - center[0], sun[1] - center[1], sun[2] - center[2]], 1);
  return { ...o, k: 'x', n: norm(at), r: Math.hypot(...at) };
}
/** How far from the Sun (m) space went then. */
const OLD_EDGE_M = 200_200;

/** Validate her state from the network. */
export function decodeRaven(raw: unknown, now: number): RavenWire | null {
  if (!raw || typeof raw !== 'object') return null;
  const sent = raw as Record<string, unknown>;
  const o = sent.k === 's' ? fromOldSpace(sent) : sent;
  if (!o) return null;
  if (typeof o.b !== 'string' || !o.b || o.b.length >= 128) return null;
  if (!within(o.e, 1, (now + AHEAD_S) * 10) || !within(o.t, 0, now + AHEAD_S) || !within(o.s, 0, now + AHEAD_S)) return null;
  if (!isUnit(o.n) || !isUnit(o.h) || (o.f === undefined && Math.abs(dot(o.n, o.h)) > 1e-3)) return null;
  const realm = realmOf(o.k);
  if (!realm) return null;
  const free = o.f === undefined ? null : decodeFree(o.f, o.h);
  if (free === undefined) return null;
  if (realm === 'space') {
    if (!free || !within(o.r, 0, SPACE_EDGE_M + 200)) return null;
  } else {
    const world = WORLDS[realm];
    if (!within(o.r, world.radius - LOWEST_M, free ? world.far + 200 : world.radius + LEVEL_TOP_M)) return null;
  }
  const lean = o.i;
  if (lean !== undefined && !(Array.isArray(lean) && lean.length === 3 && lean.every((x) => within(x, -4, 4)))) return null;
  const auto = decodeAutoTo(o.a);
  const most = free ? DEEP_MAX : SPEED_MAX;
  if (!within(o.v, -most, most) || !within(o.c, -LIFT_HARD, LIFT_HARD) || !within(o.w, -2, 2) || !within(o.l, 0, 25)) return null;
  return {
    e: o.e, b: o.b, m: o.m === 1 ? 1 : 0, n: norm(o.n), h: free ? norm(o.h) : norm(tangentAt(o.h, o.n)), r: o.r, v: o.v, c: o.c, w: o.w, l: o.l, t: o.t, s: o.s,
    ...(o.o === 1 ? { o: 1 as const } : {}),
    ...(realm === 'earth' ? {} : { k: realmKey(realm) }),
    ...(lean ? { i: lean as Vec3 } : {}),
    ...(free ? { f: free } : {}),
    ...(auto && o.o !== 1 ? { a: auto } : {}),
  };
}

/** Undefined when it makes no sense. */
function decodeFree(raw: unknown, h: Vec3): RavenWire['f'] {
  const { u, d, q } = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  if (!isUnit(u) || Math.abs(dot(u, h)) > 1e-3 || !within(q, -2, 2)) return undefined;
  if (!Array.isArray(d) || d.length !== 3 || !d.every((x) => within(x, -2 * DEEP_MAX, 2 * DEEP_MAX))) return undefined;
  return { u: norm(tangentAt(u, h)), d: d as Vec3, q };
}

/** Where a player walks on a world that is not the Earth: their body's centre in its frame. */
export interface Walk { world: WorldId; at: Vec3 }
export function decodeWalk(world: unknown, raw: unknown): Walk | null {
  if (!isWorld(world) || world === 'earth' || !Array.isArray(raw) || raw.length !== 3 || !raw.every(isNum)) return null;
  const at = raw as Vec3;
  const { radius } = WORLDS[world];
  return within(Math.hypot(...at), radius - LOWEST_M, radius + PLANET_REACH_M) ? { world, at } : null;
}

export function decodeAboard(raw: unknown): AboardWire | null {
  if (!raw || typeof raw !== 'object') return null;
  const { x, y, z, t } = raw as Record<string, unknown>;
  if (t === 1) return isNum(x) && isNum(y) && isNum(z) && inRopeReach(x, y, z) ? { x, y, z, t } : null;
  return within(x, -6, 6) && within(y, -10, CEILING) && within(z, BOW_Z - 1, STERN_Z + 25) ? { x, y, z } : null;
}

/** Does `a` replace `b`? */
export function newer(a: RavenWire, b: RavenWire): boolean {
  if (a.e !== b.e) return a.e > b.e;
  return a.b === b.b ? a.t > b.t : a.b < b.b;
}

// ── Flight model ────────────────────────────────────────────────────

/** Top speed ahead and astern (m/s). */
export const SPEED_MAX = 40;
const ASTERN_MAX = 8;
/** Climb and descent (m/s) near the ground, how much of that each metre of height adds, and the most she ever does. */
export const LIFT_MAX = 12;
const LIFT_PER_M = 0.15;
const LIFT_FREE_M = 60;
const LIFT_HARD = 45;
/** Shoving herself up off a hill (m/s). */
const LIFT_SHOVE = 30;
export const TURN_MAX = 0.55;
/** How fast she answers the controls: m/s², m/s², rad/s². */
const THRUST = 9;
const LIFT = 9;
const TWIST = 0.9;
/** Top speed ahead and astern in space (m/s), how much of it she has for each metre above the last of the air, and her thrust (m/s²). */
export const SPACE_MAX = 90;
const SPACE_ASTERN = 20;
const SPACE_PER_M = 0.15;
const SPACE_THRUST = 12;
/** Farther than this (m) from every world she may go faster still: how much for each metre, and the most (m/s). */
const DEEP_FROM_M = 3000;
const DEEP_PER_M = 0.05;
export const DEEP_MAX = 2_000_000;
/** Her drive in the deep: how much thrust (m/s²) each m/s adds, so she can use the speed the distance allows. It takes her to a world thousands of kilometres off in minutes. */
const DEEP_THRUST = 0.12;
/** Nose up and down in space (rad/s). */
const PITCH_MAX = 0.5;
/** How quickly the way she goes comes round to the way she points (1/s). */
const ALIGN = 1.5;
/** She rights herself a little lower than she lets go of level, so she never dithers between the two (m). */
const LEVEL_KEEP_M = 15;
/** Righting herself: the most she turns (rad/s), and the least before she is there. */
const RIGHT_MAX = 0.6;
const RIGHT_MIN = 0.08;
/** Room kept under her belly (m): hovering, and at speed over treetops. */
const HOVER_M = 4;
const CRUISE_M = 15;
/** Below this height over the ground (m) and coming down, she looks for a place to stand. */
const LANDING_FROM_M = 25;
/** The steepest she can stand (m from the lowest ground to the highest), and the longest ramp she has. */
const LANDING_SPAN_M = 3.6;
const LANDING_RAMP_M = 14;
/** How far ahead (s) she looks for rising ground. */
const LOOK_AHEAD_S = 5;
/** How often (s) she looks at the ground, and re-reads what stands on it. */
const LOOK_EVERY_S = 0.1;
const OBSTACLES_EVERY_S = 1;

/** Viewers trust a silent pilot's last course this long (s); then the controls are free. */
export const PILOT_SILENT_S = 3;
const EASE_S = 0.5;
/** On autopilot with nobody's device flying her for this long (s), the first aboard takes over; the next after twice as long, and so on. */
const RELIEF_S = 8;
/** The pilot's hand on the stick or the buttons: from here on they have her. */
const HAND = 0.25;
/** With nobody aboard, how long (s) before she goes home: from the air, space or another world, from the Earth's ground, and beside her berth. */
export const HOME_FROM_AIR_S = CREWLESS_S;
export const HOME_FROM_LAND_S = 20 * 60;
const HOME_FROM_BERTH_S = 15;
const BESIDE_BERTH_M = 18;
/** News that she is home is passed on this long (s). */
const HOME_NEWS_S = 60;
/** With nobody of this device aboard, a reload within this long (ms) finds her where she was. Someone aboard has a day (`PLACE_MS`). Both only on the Earth's ground: anywhere else she has gone home after `HOME_FROM_AIR_S`. */
const REMEMBER_MS = 15 * 60 * 1000;
/** Your place in a voyage you dropped out of, kept while that voyage lasts, up to a day (ms). */
const PLACE_KEY = 'raven-place-v1';
const PLACE_MS = 24 * 60 * 60 * 1000;
/** Away longer than this (s), alone, you used none of her air, power and heat. */
const ADRIFT_FROM_S = 120;
/** Back after a while, this long (s) to hear of anyone else aboard. */
const ADRIFT_WAIT_S = 6;
/** Back too late to have held her anchor yourself, this long (s) for SWARM to find somebody else who did. */
const CREW_WAIT_S = 45;
/** Ashore this long (s) beside her while she stands, you have left the voyage. */
const ASHORE_S = 2;
/** Someone who said something within this long (s) is online: a page out of sight speaks about once a minute. */
const HEARD_S = 75;
/** How often (s) the ground below is judged for the lookout. */
const CALL_EVERY_S = 0.5;
/** Others' avatar bodies are named for their mesh peer id. */
const peerOf = (bodyId: string) => (bodyId.startsWith('peer-') ? bodyId.slice(5) : bodyId);
interface Place { s: number; j: number; spot: AboardWire }

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
function norm(v: Vec3): Vec3 {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}
function tangentAt(v: Vec3, n: Vec3): Vec3 {
  const d = dot(v, n);
  return [v[0] - n[0] * d, v[1] - n[1] * d, v[2] - n[2] * d];
}
/** Turn tangent `h` at `n` by `a` radians to starboard. */
function turned(h: Vec3, n: Vec3, a: number): Vec3 {
  const s = starboardOf(n, h);
  const c = Math.cos(a);
  const k = Math.sin(a);
  return norm([h[0] * c + s[0] * k, h[1] * c + s[1] * k, h[2] * c + s[2] * k]);
}
const approach = (value: number, target: number, step: number) => value + Math.max(-step, Math.min(step, target - value));
const clamp = (v: number, low: number, high: number) => Math.max(low, Math.min(high, v));

/** Rotate `v` about the axis and by the angle of `a`. */
function spun(v: Vec3, a: Vec3): Vec3 {
  const l = Math.hypot(...a);
  if (l < 1e-12) return v;
  const [x, y, z] = [a[0] / l, a[1] / l, a[2] / l];
  const c = Math.cos(l);
  const s = Math.sin(l);
  const d = (x * v[0] + y * v[1] + z * v[2]) * (1 - c);
  return [
    v[0] * c + (y * v[2] - z * v[1]) * s + x * d,
    v[1] * c + (z * v[0] - x * v[2]) * s + y * d,
    v[2] * c + (x * v[1] - y * v[0]) * s + z * d,
  ];
}
const scale = (v: Vec3, k: number): Vec3 => [v[0] * k, v[1] * k, v[2] * k];
const plus = (a: Vec3, b: Vec3, k = 1): Vec3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const NIL: Vec3 = [0, 0, 0];

/** The shortest turn that takes unit `a` to unit `b`, about `spare` when they are opposite. */
function turnTo(a: Vec3, b: Vec3, spare: Vec3): Vec3 {
  const x = cross(a, b);
  const s = Math.hypot(...x);
  const angle = Math.atan2(s, dot(a, b));
  return s < 1e-6 ? (angle > 1 ? scale(spare, Math.PI) : NIL) : scale(x, angle / s);
}

/** Where she is and how she lies, in the frame she is reckoned in. */
interface Rig { world: Realm; origin: Vec3; up: Vec3; heading: Vec3 }

/** The turn that takes one rig's axes to another's. */
function turnBetween(from: Rig, to: Rig): Vec3 {
  const first = turnTo(from.up, to.up, from.heading);
  const rest = turnTo(norm(spun(from.heading, first)), to.heading, to.up);
  // Both are small here: hand-overs and corrections.
  return plus(first, rest);
}

function inWorld(rig: Rig, world: Realm): Rig {
  if (rig.world === world) return rig;
  const a = frameOf(rig.world);
  const b = frameOf(world);
  const dir = (v: Vec3) => turnInto(a, b, v);
  return { world, origin: toFrame(b, fromFrame(a, rig.origin)), up: dir(rig.up), heading: dir(rig.heading) };
}

/**
 * How she moves. Level: `n` is under her, `h` her level heading, `v` and `c`
 * ahead and up, and `lean` how far she still is from upright. In space
 * (`free`): `n`·`r` is where she is, `h` and `u` where she and her decks
 * point, `v` the speed asked for and `d` her real way through space.
 */
interface Motion {
  world: Realm; n: Vec3; h: Vec3; r: number; v: number; c: number; w: number; lean: Vec3;
  free: { u: Vec3; d: Vec3; q: number } | null;
}

const rigOf = (m: Motion): Rig => ({
  world: m.world, origin: scale(m.n, m.r),
  up: m.free ? m.free.u : spun(m.n, m.lean), heading: m.free ? m.h : spun(m.h, m.lean),
});
const still = (m: Motion) => !m.v && !m.c && !m.w && !m.lean.some(Boolean) && (!m.free || (!m.free.q && !m.free.d.some(Boolean)));

/** Her course for `dt` seconds with the controls held as they are. */
function advance(m: Motion, dt: number): void {
  const { free } = m;
  if (free) {
    if (m.w) m.h = turned(m.h, free.u, m.w * dt);
    if (free.q) {
      const tip = scale(starboardOf(free.u, m.h), free.q * dt);
      m.h = norm(spun(m.h, tip));
      free.u = spun(free.u, tip);
    }
    free.u = norm(tangentAt(free.u, m.h));
    const want = scale(m.h, m.v);
    free.d = lerp(free.d, want, 1 - Math.exp(-ALIGN * dt));
    if (!m.v && Math.hypot(...free.d) < 0.02) free.d = NIL;
    const p = plus(scale(m.n, m.r), free.d, dt);
    m.r = Math.hypot(...p);
    m.n = norm(p);
    return;
  }
  const over = Math.hypot(...m.lean);
  if (over) {
    const less = clamp(over * 1.2, RIGHT_MIN, RIGHT_MAX) * dt;
    m.lean = less >= over ? NIL : scale(m.lean, 1 - less / over);
  }
  if (m.w !== 0) m.h = turned(m.h, m.n, m.w * dt);
  const arc = (m.v * dt * EARTH_RADIUS) / m.r;
  if (Math.abs(arc) > 1e-9) {
    // Astern is ahead along the opposite tangent.
    const way = arc < 0 ? (m.h.map((x) => -x) as Vec3) : m.h;
    const n = travel(m.n, way, Math.abs(arc));
    m.h = norm(tangentAt(m.h, n));
    m.n = n;
  }
  m.r += m.c * dt;
}

/** Where a state sent as `w` puts her at shared time `now`. */
export function reckon(w: RavenWire, now: number): Motion {
  const m: Motion = {
    world: realmOf(w.k) ?? 'earth', n: w.n, h: w.h, r: w.r, v: w.v, c: w.c, w: w.w, lean: w.i ?? NIL, free: w.f ? { ...w.f } : null,
  };
  if (w.l > 0 || still(m)) return m;
  const run = clamp(now - w.t, 0, PILOT_SILENT_S);
  const steps = Math.ceil(run / 0.1);
  for (let i = 0; i < steps; i++) advance(m, run / steps);
  return m;
}

const poseOf = (m: Motion): ShipPose => ({ up: m.n, heading: m.h, starboard: starboardOf(m.n, m.h), deckRadius: m.r });

export type { PilotInput } from './autopilot';
const AT_REST: PilotInput = { ahead: 0, turn: 0, lift: 0 };

/** What stands on the ground: where, how tall (m) above it, and whether she could stand on it. */
interface Obstacle { n: Vec3; top: number }

/** Too small or soft to matter to a ship. */
const TRIFLE = /flower|grass|bee|fish|drop|seed|mushroom|water|mountain|volcano|npc|glow/;
function obstacleHeight(kind: string): number {
  if (TRIFLE.test(kind)) return 0;
  if (/tree|wetwork/.test(kind)) return 12;
  if (/bar-|pub/.test(kind)) return 10;
  if (/home|house|apartment|tower|roof/.test(kind)) return 8;
  return 4;
}

/** What stands on a world, in that world's frame. */
export function readObstacles(world: WorldId): Obstacle[] {
  const out: Obstacle[] = [];
  const pose = getEarthPose();
  for (const b of getBuilderBlockEngine().listBlocks()) {
    const height = obstacleHeight(b.kind);
    const away = blockAway(b);
    if (!height || (away?.world ?? 'earth') !== world) continue;
    const n = away ? norm(away.at) : worldPosToLocalNormal(blockWorldPos(b), pose);
    out.push({ n, top: groundOver(n, world) + Math.max(0, b.upOffset) + height });
  }
  return out;
}

/** The footing (`shipDeck.ts`) that holds whoever is outside on a rope. */
export const ROPE_FOOTING = 'raven-rope';

/** Whoever walks, swims or stands: the player and everyone they can see. */
type Passenger = { id: string; x: number; y: number; z: number; /** Outside, on a rope. */ out?: boolean };

export const PILOT_NOTES = {
  room: 'No room to land here: something is in the way. Find open ground.',
  steep: 'Too steep to land here. Find flatter ground.',
  hot: 'The ramp would come down in lava. Find another place.',
  wet: 'She can’t stand in the water. Find dry ground.',
  anchor: 'The anchor is down. Raise it by the back door to fly her.',
  edge: 'That is as far out as she goes. Turn back for a world, or home.',
} as const;
export type PilotNote = keyof typeof PILOT_NOTES | null;

/** Is there lava on Cindra where you step off her ramp? */
function rampInLava({ pose, rampLength }: Stand): boolean {
  const foot = STERN_Z + rampLength;
  for (let z = foot - 1; z <= foot + 3; z += 0.5) {
    for (let x = -RAMP_HALF - 0.4; x <= RAMP_HALF + 0.4; x += 0.5) if (isCindraLava(norm(shipToEarth(pose, x, 0, z)))) return true;
  }
  return false;
}

/** Is there room, on dry level ground, for her to stand? */
export function landingAt(n: Vec3, h: Vec3, obstacles: readonly Obstacle[], world: World = WORLDS.earth): { stand: Stand; why: PilotNote } {
  const stand = standAt(n, h, world);
  const { pose } = stand;
  const clear = Math.cos(45 / world.radius);
  const blocked = obstacles.some((o) => {
    if (dot(o.n, n) < clear) return false;
    const p = earthToShip(pose, o.n.map((x) => x * world.radius) as Vec3);
    return p.z > BOW_Z - 7 && p.z < STERN_Z + stand.rampLength + 1 && Math.abs(p.x) < (p.z > STERN_Z ? 2.6 : 8.5);
  });
  // A jetty, a boat or a rooftop is not ground.
  const onDeck = world.id === 'earth' && [BOW_Z, -8, 2, STERN_Z].some((z) => deckElevationAt(norm(shipToEarth(pose, 0, 0, z)), undefined, 'the-raven') > -Infinity);
  const why = blocked || onDeck ? 'room'
    : world.id === 'earth' && stand.low < waterLevelAt(n) + 0.3 ? 'wet'
    : stand.high - stand.low > LANDING_SPAN_M || stand.rampLength > LANDING_RAMP_M ? 'steep'
    : world.id === 'cindra' && rampInLava(stand) ? 'hot'
    : null;
  return { stand, why };
}

// ── The Raven ───────────────────────────────────────────────────────

/** Her pose for drawing: her origin and axes, Earth-local, between two physics ticks. */
export interface DrawnPose { origin: Vec3; up: Vec3; heading: Vec3; starboard: Vec3 }

const lerp = (a: Vec3, b: Vec3, k: number): Vec3 => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];

/** What a player's presence says of her. `rm`: where they walk on the Moon; `rw`: which planet they walk on, and where. */
interface RavenPresence { rv?: RavenWire; rd?: AboardWire & Partial<CrewWire>; rc?: Course; rk?: PotWire; rb?: CatWire; rn?: CalendarWire; rt?: TasksWire; ra?: SuppliesWire; rg?: AnchorWire; rm?: Vec3; rw?: { k: WorldId; p: Vec3 } }

export class RavenFlight {
  readonly berth: Berth;
  /** Earth-local, whatever world she is at. */
  private at: Berth;
  /** The ground she stands on, while she stands: in that world's frame, and the same object until she leaves. */
  private stood: Berth | null;
  private rig: Rig;
  private before: Rig;
  /** The latest state known, or null while she has not left her berth. */
  private wire: RavenWire | null = null;
  /** True while this device moves her: at the controls, or coasting to a stop after. */
  private mine = false;
  private motion: Motion;
  /** Was she in space when last placed? */
  private free = false;
  private ease: { off: Vec3; turn: Vec3 } | null = null;
  private seated = false;
  private input: PilotInput = { ahead: 0, turn: 0, lift: 0 };
  /** Climbed into space on a held key: it tips her nose only once it has been let go. */
  private climbHeld = false;
  /** Braked to a stop in space on a held key: it takes her astern only once it has been let go. */
  private brakeHeld = false;
  private auto: Autopilot | null = null;
  /** How long (s) nobody's device has flown her, though she is on autopilot. */
  private unflown = 0;
  /** Where the autopilot found no ground to land on. */
  private lost: string | null = null;
  private noted: PilotNote = null;
  private floor = 0;
  private slow = SPEED_MAX;
  private spot: { stand: Stand; why: PilotNote } | null = null;
  private obstacles: Obstacle[] = [];
  private lookIn = 0;
  private obstaclesIn = 0;
  private alone = 0;
  private self: Passenger | null = null;
  private aboardNow = new Set<string>();
  /** A portal boarder who loses a simultaneous last-berth claim goes back to the pub. */
  private fromTavern = false;
  /** Where this player walks on another world. */
  private walk: Walk | null = null;
  /** This player's rope while they are outside, which way they look (ship frame: ahead, right), and whether they are hauling in. */
  private rope: Rope | null = null;
  private gaze: { ahead: Vec3; right: Vec3 } = { ahead: [0, 0, 1], right: [-1, 0, 0] };
  private hauling = false;
  private out: readonly Passenger[] = [];
  private boarding: AboardWire | null = null;
  private boardingFor = 0;
  /** Alone, you were away since then (shared clock, s): nobody used her air, power and heat. `wait`: first see who else is aboard (s). */
  private adrift: { since: number; wait: number } | null = null;
  private savedAt = 0;
  /** The landing last heard of, so it is worked out once. */
  private heard: Vec3 | null = null;
  private listeners = new Set<() => void>();
  private lastAngle: number | null = null;
  private faceBow = false;
  /** Ashore: the way to turn the view (rad from the village's north, to the left), after the tavern door. */
  private faceAshore: number | null = null;
  private drawn: DrawnPose | null = null;
  /** The Earth as it was at the last physics step: `at` and every body's place are true at this pose, not at that of the frame since. */
  private stepped: EarthPose | null = null;
  readonly crew = new RavenCrew();
  /** Where Bob the Green Cat is lying. */
  readonly cat = new BobCat();
  /** The galley's stew pot. */
  readonly pot = new StewPot();
  /** The calendar on the galley wall. */
  readonly calendar = new CrewCalendar();
  /** The day's tasks the crew have done between them. */
  readonly tasks = new CrewTasks();
  /** Her air, power and heat. */
  readonly supplies = new Supplies();
  private readonly anchor = new ShipAnchor();
  /** When each player last said anything (shared clock, s), by peer id. */
  private heardAt = new Map<string, number>();
  /** She went home while you were away: how long (s) until it is certain nobody else kept her out. */
  private missed: number | null = null;
  /** That voyage, while another of the crew on her anchor (`crew`) may turn out to be online: `after` this long (s), so that anyone who knows better is heard first. */
  private lapsed: { crew: string[]; after: number; resume: (now: number) => void } | null = null;
  private berthed: Place | null = null;
  private leftFor: number | null = null;
  private refused = 0;
  private called: { at: number; why: PilotNote } | null = null;

  constructor(berth: Berth, private selfId: () => string, private peerId: () => string = selfId,
    /** Is this mesh peer connected to SWARM, in the Brain or not? */
    private online: (peerId: string) => boolean = () => false) {
    this.berth = berth;
    this.at = berth;
    this.stood = berth;
    this.motion = this.atBerth();
    this.rig = this.before = rigOf(this.motion);
  }

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  };
  private emit(): void { for (const fn of this.listeners) fn(); }

  private atBerth(): Motion {
    const { up, heading, deckRadius } = this.berth.pose;
    return { world: 'earth', n: up, h: heading, r: deckRadius, v: 0, c: 0, w: 0, lean: NIL, free: null };
  }

  /** Where she is now: the frame of her decks and walls. */
  now = (): Berth => this.at;
  /** Where she stands, while she stands, in the frame of the world she stands on. */
  landed = (): Berth | null => this.stood;
  /** The world she is over or nearest to, and whether she is out in space. */
  world = (): World => {
    const { world, n, r } = this.motion;
    return world === 'space' ? nearestWorld(world, scale(n, r)).world : WORLDS[world];
  };
  inSpace = (): boolean => !!this.motion.free;
  /** Is this body (by its physics id) aboard? */
  carries = (bodyId: string): boolean => this.aboardNow.has(bodyId);
  /** The world this player walks on outside her, when it is not the Earth. */
  walkingOn = (): World | null => this.walk && WORLDS[this.walk.world];
  piloting = (): boolean => this.seated;
  /** When this voyage began (shared clock, s), or null while she is home. */
  voyage = (): number | null => (this.wire && !this.wire.o ? this.wire.s : null);
  /** Standing on the Earth with the ramp down: fresh air and warmth come in. */
  openToAir = (): boolean => !!this.stood && this.motion.world === 'earth';
  /** How full (0..1) her air, power or heat is. At home everything is full. */
  level(id: SupplyId, now = getEarthPoseTime()): number {
    const since = this.voyage();
    return since === null || (id !== 'power' && this.openToAir()) ? 1 : this.supplies.level(id, since, now);
  }
  /** What she has run out of. Standing on the Earth, nobody aboard is the worse for it. */
  runOut = (now = getEarthPoseTime()): SupplyId[] => (this.openToAir() ? [] : SUPPLIES.filter((s) => this.level(s.id, now) === 0).map((s) => s.id));
  /** Someone who dies aboard, under way, stays aboard as a ghost. */
  keepsGhost = (): boolean => !!this.self && this.voyage() !== null;
  /** Is the player aboard, and where? */
  aboard = (): Passenger | null => this.self;
  note = (): PilotNote => this.noted;

  /** Ground speed and climb (m/s), and height of her belly over what is below (m). In space, her speed whichever way. */
  readout(): { speed: number; climb: number; height: number; landed: boolean; space: boolean } {
    const { v, c, r, n, free } = this.motion;
    const world = this.world();
    const p = this.motion.world === 'space' ? toFrame(world.frame(), this.at.pose.origin!) : scale(n, r);
    return {
      speed: free ? Math.hypot(...free.d) : Math.abs(v), climb: c, height: Math.max(0, Math.hypot(...p) - BELLY_T - world.radius - world.surface(norm(p))),
      landed: this.at.rampLength > 0, space: !!free,
    };
  }

  /** Is someone else at the controls? */
  flownByOther(now = getEarthPoseTime()): boolean {
    const w = this.wire;
    return !!w && !this.mine && w.m === 1 && now - w.t < PILOT_SILENT_S;
  }

  /** Mesh peer id of whoever is at the controls, or null. */
  pilot(now = getEarthPoseTime()): string | null {
    return this.seated ? this.peerId() : this.flownByOther(now) ? this.wire!.b : null;
  }
  /** How many times this player was turned away because she was full. */
  turnedAway = (): number => this.refused;

  /** Could she stand on what is below her? Null: yes, and she is in the air. */
  groundBelow(now = getEarthPoseTime()): PilotNote {
    if (!this.called || Math.abs(now - this.called.at) > CALL_EVERY_S) {
      this.called = { at: now, why: this.motion.free ? null : landingAt(this.motion.n, this.motion.h, this.mine ? this.obstacles : this.readGround(), this.world()).why };
    }
    return this.called.why;
  }

  private readGround(): Obstacle[] { return this.motion.world === 'space' ? [] : readObstacles(this.motion.world); }

  // ── Sleeping, and going home ──────────────────────────────────────

  /** Lie down in a bunk nobody else has. */
  lieDown(id: BunkId, now = getEarthPoseTime()): boolean {
    return !this.seated && !!this.self && !this.self.out && this.crew.take(id, now);
  }
  /** Out of the bunk, on your feet beside it. */
  getUp(physics: Pick<UqrcPhysics, 'getBody'>): void {
    const id = this.crew.myBunk();
    if (!id) return;
    this.crew.leavePost();
    if (this.self) this.set(physics, { ...spotOf(id).up, y: 0 });
  }
  /** For someone asleep aboard, which way their feet point (world), else null. */
  asleep(peer: string | null): Vec3 | null {
    const m = this.crew.aboard().find((c) => (peer === null ? c.self : c.id === peer));
    return m?.bunk ? quatRotate(getEarthPose().spinQuat, this.at.pose.heading) : null;
  }
  /** You chose to go home: your place in this voyage is given up. */
  goAshore(): void {
    this.leaveControls();
    this.rope = null;
    this.crew.leaveShip();
    this.self = null;
    this.aboardNow.delete(this.selfId());
    this.fromTavern = false;
    this.walk = null;
    this.leftFor = null;
    this.forgetPlace();
  }

  // ── The anchor ────────────────────────────────────────────────────

  /** Is her anchor down? */
  anchored = (): boolean => this.anchor.down(this.voyage()) !== null;
  /** In space or landed, on a voyage: the anchor has something to hold. */
  canAnchor = (): boolean => this.voyage() !== null && (this.inSpace() || (!!this.stood && this.stood !== this.berth));
  /** Drop it, made fast to everyone aboard. */
  dropAnchor(now = getEarthPoseTime()): boolean {
    if (!this.self || this.self.out || this.anchored() || !this.canAnchor()) return false;
    this.anchor.drop(this.voyage()!, this.crew.aboard(), now);
    this.emit();
    return true;
  }
  raiseAnchor(): boolean {
    if (!this.self || this.self.out || !this.anchored()) return false;
    this.anchor.raise();
    this.emit();
    return true;
  }
  /** Is this player one of those her anchor is made fast to? */
  private onAnchor(): boolean {
    const p = this.anchor.down(this.voyage())?.p;
    return !!p && (p.includes(this.peerId()) || p.includes(this.selfId()));
  }
  /** Down, with at least one of its crew online. */
  private held(now: number): boolean {
    const down = this.anchor.down(this.voyage());
    return !!down && (this.onAnchor() || down.p.some((id) => now - (this.heardAt.get(id) ?? -Infinity) < HEARD_S || this.online(id)));
  }
  /** Once, after you come back: she went home without a crew while you were away. */
  flewHome(): boolean {
    if (this.missed === null || this.missed > 0) return false;
    this.missed = null;
    return this.voyage() === null;
  }

  // ── Out on a rope ─────────────────────────────────────────────────

  /** Out through the back door, tied on. Only in space. */
  goOutside(physics: PlacementPhysics): boolean {
    if (!this.motion.free || !this.self || this.seated || this.rope || this.crew.myBunk()) return false;
    const rope = pushedOff();
    const [x, y, z] = rope.at;
    if (!this.set(physics, { x, y, z, t: 1 })) return false;
    this.crew.leavePost();
    this.hauling = false;
    this.rope = rope;
    this.emit();
    return true;
  }
  /** Is this player outside on a rope? */
  onRope = (): boolean => !!this.rope;
  /** Holding the rope hauls you in; let go and you drift. */
  haul(on: boolean): void { this.hauling = on; }
  /** Which way this player looks (ship frame): the way they push off out there. */
  setGaze(ahead: Vec3, right: Vec3): void { this.gaze = { ahead, right }; }
  /** Everyone outside on a rope, by body id: their feet in the ship frame. */
  outside = (): readonly Passenger[] => this.out;

  /** This player's step outside. True when they come in: hauled to the door, or she has left space. */
  private float(physics: Partial<Pick<UqrcPhysics, 'getIntent'>>, dt: number): boolean {
    const me = this.self;
    if (!me?.out) {
      if (this.rope) { this.rope = null; this.emit(); }
      return false;
    }
    if (!this.rope) { this.rope = { at: [me.x, me.y, me.z], vel: NIL, held: 0 }; this.emit(); }
    const go = physics.getIntent?.(this.selfId());
    const { ahead, right } = this.gaze;
    const want = plus(scale(ahead, go?.fwd ?? 0), right, go?.right ?? 0);
    const push = scale(want, 1 / Math.max(1, Math.hypot(...want)));
    if (this.motion.free && !stepRope(this.rope, push, this.hauling, dt)) return false;
    this.rope = null;
    this.hauling = false;
    Object.assign(me, REBOARD_SPOT, { out: false });
    this.emit();
    return true;
  }

  setInput(input: PilotInput): void {
    this.input = input;
    if (this.auto && this.seated && Math.max(Math.abs(input.ahead), Math.abs(input.turn), Math.abs(input.lift)) > HAND) this.stopAutopilot();
    if (input.lift <= 0) this.climbHeld = false;
    if (input.ahead >= -0.1) this.brakeHeld = false;
  }

  /** Is the pilot working the controls of a ship that answers them? Then the view belongs on the bow. */
  steering(): boolean {
    const { ahead, turn, lift } = this.input;
    return this.seated && this.at.rampLength === 0 && !this.anchored() && Math.max(Math.abs(ahead), Math.abs(turn), Math.abs(lift)) > 0.1;
  }

  // ── The autopilot ─────────────────────────────────────────────────

  /** Where the autopilot is taking her, or null when it is off. */
  autopilot = (): AutoTo | null => (this.voyage() === null ? null : this.mine ? this.auto?.to : this.wire?.a) ?? null;

  /** From the controls: have her fly herself to a world, or to a place on the Earth (`n`), and land. */
  startAutopilot(name: string, n: Vec3, now = getEarthPoseTime()): boolean {
    if (!this.seated) return false;
    this.crew.setCourse(n, name, now, true);
    this.lost = null;
    this.auto = new Autopilot(this.bound(name, n));
    this.climbHeld = this.brakeHeld = false;
    this.emit();
    return true;
  }
  /** Whoever has the controls takes her back. */
  stopAutopilot(): void {
    if (!this.seated || !this.auto) return;
    this.auto = null;
    this.emit();
  }
  /** Once: the place the autopilot found no ground to land near. */
  nowhereToLand(): string | null {
    const { lost } = this;
    this.lost = null;
    return lost;
  }

  /** A course as the autopilot flies it: "the Earth" is home. */
  private bound(name: string, n: Vec3): AutoTo {
    const k = worldNamed(name)?.id ?? 'earth';
    return { k, name, ...(k === 'earth' ? { n: worldNamed(name) ? this.berth.pose.up : n } : {}) };
  }

  /** How the controls are held now: by the pilot, or by the autopilot. */
  private hands(dt: number): PilotInput {
    if (!this.auto) return this.input;
    const course = this.crew.course();
    // The navigator chose another place.
    if (course) {
      const to = this.bound(course.name, course.n);
      if (!sameTo(to, this.auto.to)) this.auto = new Autopilot(to);
    }
    const { to } = this.auto;
    const m = this.motion;
    const landed = this.at.rampLength > 0;
    const world = this.world();
    // Just down out of space: what stands here has not been read yet.
    if (!m.free && !landed && this.obstaclesIn <= 0) this.obstacles = this.readGround();
    const go = landed && world.id === to.k && !to.n ? null : this.auto.steer({
      n: m.n, h: m.h, r: m.r, v: m.v, world: world.id, space: !!m.free, landed, pose: this.at.pose, floor: this.floor,
      refused: this.noted !== null && this.noted !== 'anchor',
      // Up on a peak above where level flight ends, older versions would not believe her.
      canLand: (n, h) => world.surface(n) < world.level && !landingAt(n, h, this.obstacles, world).why,
    }, dt);
    if (go) return go;
    if (!landed) this.lost = to.name;
    this.auto = null;
    this.emit();
    return AT_REST;
  }

  /** On autopilot, and whoever's device flew her is gone: someone else aboard carries on. */
  private relieve(w: RavenWire, dt: number, now: number): void {
    if (!w.a || w.o || !this.self || now - w.t < PILOT_SILENT_S) { this.unflown = 0; return; }
    this.unflown += dt;
    const rank = this.crew.aboard().findIndex((c) => c.self);
    if (rank < 0 || this.unflown < RELIEF_S * (rank + 1)) return;
    this.auto = new Autopilot(w.a);
    this.own(now, w.s);
    this.emit();
  }

  // ── Taking and leaving the controls ───────────────────────────────

  takeControls(now = getEarthPoseTime()): boolean {
    if (this.seated) return true;
    if (!this.self || this.self.out || this.flownByOther(now)) return false;
    this.seated = true;
    this.crew.leavePost();
    this.faceBow = true;
    this.input = { ahead: 0, turn: 0, lift: 0 };
    this.noted = null;
    // On autopilot she flies on until they steer.
    const to = this.autopilot();
    if (!this.auto || !to || !sameTo(this.auto.to, to)) this.auto = to && new Autopilot(to);
    this.own(now, this.voyage() ?? now);
    this.emit();
    return true;
  }

  /** Start a new epoch written by this device, from where she is shown now. */
  private own(now: number, since: number): void {
    const { rampLength } = this.at;
    if (rampLength > 0) Object.assign(this.motion, { v: 0, c: 0, w: 0, lean: NIL, free: null });
    this.mine = true;
    this.ease = null;
    this.obstaclesIn = 0;
    this.lookIn = 0;
    this.unflown = 0;
    this.wire = this.write(now, Math.max((this.wire?.e ?? 0) + 1, Math.floor(now * 10)), since, rampLength);
  }

  private write(now: number, e: number, s: number, l: number): RavenWire {
    const { world, n, h, r, v, c, w, lean, free } = this.motion;
    const near = (a: Vec3, d: number): Vec3 => [round(a[0], d), round(a[1], d), round(a[2], d)];
    return {
      e, b: this.peerId(), m: this.seated ? 1 : 0, n: vec(n, world === 'space' ? 1e12 : 1e8), h: vec(h), r: round(r, 1e4),
      v: round(v, 1e4), c: round(c, 1e4), w: round(w, 1e5), l: round(l, 1e3), t: round(now, 1e4), s,
      ...(world === 'earth' ? {} : { k: realmKey(world) }),
      ...(lean.some(Boolean) ? { i: near(lean, 1e5) } : {}),
      ...(free ? { f: { u: vec(free.u), d: near(free.d, 1e4), q: round(free.q, 1e5) } } : {}),
      ...(this.auto ? { a: { ...this.auto.to, ...(this.auto.to.n && { n: vec(this.auto.to.n) }) } } : {}),
    };
  }

  leaveControls(now = getEarthPoseTime()): void {
    if (!this.seated) return;
    this.seated = false;
    this.input = { ahead: 0, turn: 0, lift: 0 };
    this.noted = null;
    // Never left the berth: nothing began.
    if (this.at === this.berth && !this.auto) this.goHome(now);
    this.emit();
  }

  private goHome(now: number): void {
    const { rampLength } = this.berth;
    this.motion = this.atBerth();
    this.seated = false;
    this.auto = null;
    this.wire = { ...this.write(now, Math.max((this.wire?.e ?? 0) + 1, Math.floor(now * 10)), this.wire?.s ?? now, rampLength), o: 1 };
    this.mine = false;
    this.ease = null;
    this.alone = 0;
    this.place(this.berth);
  }

  /** Put her where her motion says: standing on `stand`, or in the air or space. */
  private place(stand: Berth | null): void {
    const was = this.stood;
    const wasFree = this.free;
    this.free = !!this.motion.free;
    this.stood = stand;
    this.rig = rigOf(this.motion);
    const pose = this.earthPose();
    this.at = stand && !pose.origin ? stand : { pose, rampLength: stand?.rampLength ?? 0 };
    if (was !== stand || wasFree !== this.free) this.emit();
  }

  /** Her pose, Earth-local. Level over the Earth it needs nothing more than the ground under her. */
  private earthPose(): ShipPose {
    const m = this.motion;
    if (m.world === 'earth' && !m.free && !m.lean.some(Boolean)) return poseOf(m);
    const { origin, up, heading } = inWorld(this.rig, 'earth');
    return { up, heading, starboard: starboardOf(up, heading), deckRadius: Math.hypot(...origin), origin };
  }

  // ── The network ───────────────────────────────────────────────────

  /** What to put in this player's presence. */
  presence(now = getEarthPoseTime()): RavenPresence | undefined {
    const w = this.wire;
    if (!w && !this.self && !this.walk) return undefined;
    const out: RavenPresence = {};
    if (w) out.rv = w;
    if (this.voyage() !== null) out.ra = this.supplies.wire();
    const anchor = this.anchor.wire(this.voyage());
    if (anchor) out.rg = anchor;
    if (this.walk) {
      const at = this.walk.at.map((v) => round(v, 1e3)) as Vec3;
      if (this.walk.world === 'moon') out.rm = at;
      else out.rw = { k: this.walk.world, p: at };
    }
    if (this.self) {
      out.rd = { x: round(this.self.x, 1e3), y: round(this.self.y, 1e3), z: round(this.self.z, 1e3), ...(this.self.out ? { t: 1 as const } : {}), ...this.crew.wire() };
      const course = this.crew.courseWire();
      if (course && this.voyage() !== null) out.rc = course;
      const pot = this.pot.wire();
      if (pot) out.rk = pot;
      const cat = this.cat.wire();
      if (cat) out.rb = cat;
      const page = this.calendar.wire(now);
      if (page) out.rn = page;
      const since = this.voyage();
      const tasks = since === null ? null : this.tasks.wire(since, now);
      if (tasks) out.rt = tasks;
    }
    return out;
  }

  /** Worth sending three times a second? */
  lively(): boolean {
    return this.mine || (!!this.self && !!this.wire && !this.wire.o);
  }

  /**
   * Another player's word on where she is, and where they stand aboard or walk on another world.
   * Returns the world position to draw them at when they are. `from` is their peer id.
   */
  hear(raw: unknown, now = getEarthPoseTime(), from?: string): [number, number, number] | null {
    const { rv, rd, rb, rc, rk, rn, rt, ra, rg, rm, rw } = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    if (from) {
      this.crew.hear(from, rd, rc, now);
      this.heardAt.set(from, now);
    }
    this.pot.hear(rk, now);
    this.cat.hear(rb, now);
    this.calendar.hear(rn, now);
    this.supplies.hear(ra, now);
    if (!raw || typeof raw !== 'object') return null;
    const w = decodeRaven(rv, now);
    if (w && (!this.wire || newer(w, this.wire)) && (!w.o || now - w.t < HOME_NEWS_S)) this.take(w, now);
    this.tasks.hear(rt, this.voyage(), now);
    const wasDown = this.anchored();
    this.anchor.hear(rg, now);
    if (this.anchored() !== wasDown) this.emit();
    const spot = this.voyage() === null ? null : decodeAboard(rd);
    if (spot) return this.standOn(spot);
    const { k, p } = (rw && typeof rw === 'object' ? rw : {}) as Record<string, unknown>;
    const walk = decodeWalk('moon', rm) ?? decodeWalk(k, p);
    const earth = this.placing();
    return walk && earthLocalToWorld(fromFrame(WORLDS[walk.world].frame(earth), walk.at), earth);
  }

  private take(w: RavenWire, now: number): void {
    // Someone who can't see that you are aboard, or on her anchor, sent her home: she stays.
    if (w.o && (this.self || this.boarding || this.onAnchor()) && this.wire && !this.wire.o) {
      const since = this.wire.s;
      this.wire = { ...this.wire, e: w.e };
      this.own(now, since);
      return;
    }
    const lost = this.seated;
    this.seated = false;
    this.mine = false;
    this.auto = null;
    this.wire = w;
    const m = reckon(w, now);
    const to = rigOf(m);
    const shown = inWorld(this.rig, m.world);
    // Hand over from where she is shown without a jump, unless it is another place altogether.
    const off = plus(shown.origin, to.origin, -1);
    this.ease = w.o || w.l > 0 || Math.hypot(...off) > (m.free ? 200 : 80) ? null : { off, turn: turnBetween(to, shown) };
    if (lost) this.emit();
  }

  /**
   * The pose to put a body down at, for the next step to find it there. News and
   * clicks come between steps, when the frame has already moved on: far out, that
   * is metres to kilometres, and whoever was put there fell out of the ship.
   */
  private placing = (): EarthPose => this.stepped ?? getEarthPose();

  /** Where a body's centre is (world, at `placing()`) with its feet at `p` aboard. */
  private standOn(p: AboardWire): [number, number, number] {
    const { pose } = this.at;
    const earth = this.placing();
    if (pose.origin) return earthLocalToWorld(shipToEarth(pose, p.x, p.y + BODY_LIFT_M, p.z), earth);
    const q = shipToEarth(pose, p.x, p.y, p.z);
    const r = Math.hypot(q[0], q[1], q[2]);
    const k = (r + BODY_SHELL_RADIUS - EARTH_RADIUS + FOOT_CUSHION) / r;
    return earthLocalToWorld([q[0] * k, q[1] * k, q[2] * k], earth);
  }

  // ── Every physics tick ────────────────────────────────────────────

  tick(physics: Pick<UqrcPhysics, 'getBodies'> & Partial<Pick<UqrcPhysics, 'getIntent'>> & PlacementPhysics, dt: number, now = getEarthPoseTime()): void {
    const old = this.at.pose;
    this.stepped = getEarthPose();
    this.before = this.rig;
    const riders = this.riders(physics);
    this.aboardNow = new Set(riders.map((p) => p.id));
    this.self = riders.find((p) => p.id === this.selfId()) ?? null;
    const me = this.self ? undefined : physics.getBody(this.selfId())?.footing;
    this.walk = me && isWorld(me.id) ? { world: me.id, at: me.now } : null;
    this.crew.ghost = isGhost();
    this.crew.update(this.self, riders.filter((p) => p !== this.self).map((p) => peerOf(p.id)), this.peerId(), now, dt);
    if (this.voyage() === null) this.crew.clearCourse();
    if (this.self && this.anchored()) this.anchor.join(this.peerId());
    if (!this.self) this.fromTavern = false;
    if (this.self && this.crew.over()) this.turnAway(physics, riders);
    if (this.seated && !this.self) this.leaveControls(now);

    if (this.wire && this.mine) {
      if (this.wire.b !== this.peerId()) this.own(now, this.wire.s); // our id changed as the mesh connected
      this.fly(dt);
      const stopped = still(this.motion);
      if (this.mine) this.wire = this.write(now, this.wire.e, this.wire.s, this.at.rampLength);
      if (!this.seated && stopped && !this.auto) this.mine = false;
    } else if (this.wire?.o) {
      if (this.at !== this.berth) {
        this.motion = this.atBerth();
        this.place(this.berth);
      }
      if (now - this.wire.t > HOME_NEWS_S) this.wire = null;
    } else if (this.wire) {
      this.follow(this.wire, dt, now);
      this.relieve(this.wire, dt, now);
    }

    // The Moon and the planets go on their way, and she with them.
    if (this.motion.world !== 'earth') this.at = { pose: this.earthPose(), rampLength: this.at.rampLength };
    const next = this.at.pose;
    const cameIn = this.float(physics, dt);
    if (next !== old || this.seated || this.rope || this.crew.myBunk()) this.carry(physics, riders, old, next);
    if (cameIn) this.set(physics, REBOARD_SPOT);
    this.out = riders.filter((p) => p.out);
    this.mind(dt, now, riders.length > 0 || physics.getBodies().some((b) => b.kind !== 'piece' && b.footing?.id === this.motion.world));
    const since = this.voyage();
    if (this.self && since !== null) this.supplies.tick(since, now, dt, this.openToAir(), this.crew.myPost());
    this.reboard(physics, dt);
    this.keepPlace(dt);
    this.findCrew(dt, now);
    this.remember();
  }

  private riders(physics: Pick<UqrcPhysics, 'getBodies'>): Passenger[] {
    const out: Passenger[] = [];
    const earth = getEarthPose();
    const { pose, rampLength } = this.at;
    for (const b of physics.getBodies()) {
      if ((b.kind !== 'self' && b.kind !== 'avatar') || b.meta?.attachedTo !== 'earth-surface') continue;
      const p = worldToEarthLocal(b.pos, earth);
      let f: { x: number; y: number; z: number };
      if (pose.origin) {
        f = earthToShip(pose, p);
        f.y -= BODY_LIFT_M;
      } else {
        const r = Math.hypot(p[0], p[1], p[2]) || 1;
        f = earthToShip(pose, scale(p, (r - BODY_SHELL_RADIUS - FOOT_CUSHION + EARTH_RADIUS) / r));
      }
      if (isInside(f.x, f.y, f.z, rampLength)) out.push({ id: b.id, ...f });
      else if (this.motion.free && inRopeReach(f.x, f.y, f.z)) out.push({ id: b.id, ...f, out: true });
    }
    return out;
  }

  private set(physics: PlacementPhysics, at: AboardWire): boolean {
    const { pose, rampLength } = this.at;
    // A portal arrives directly on the ship's own floor, even before the next physics step.
    const onShip = !!pose.origin && isInside(at.x, at.y, at.z, rampLength);
    const local: Vec3 = [at.x, at.y + BODY_LIFT_M, at.z];
    return placeBody(physics, this.selfId(), this.standOn(at),
      onShip || at.t ? { id: at.t ? ROPE_FOOTING : 'the-raven', prev: [...local], now: [...local] } : undefined, this.placing());
  }

  /** Resolve simultaneous last-place claims safely, even with no ramp below. */
  private turnAway(physics: PlacementPhysics, riders: Passenger[]): void {
    const { rampLength } = this.at;
    const viaPub = this.fromTavern || rampLength === 0;
    if (viaPub
      ? !placeBody(physics, this.selfId(), pubLandingPos())
      : !this.set(physics, { x: 0, y: -rampLength * 0.3, z: STERN_Z + rampLength + 1.5 })) return;
    riders.splice(riders.indexOf(this.self!), 1);
    if (viaPub) this.steppedAshore(INTO_THE_PUB);
    else this.goAshore();
    this.refused++;
  }

  /** The pilot's side: answer the controls, keep off the ground, take off and land. */
  private fly(dt: number): void {
    const m = this.motion;
    const held = this.anchored();
    const go = held ? AT_REST : this.hands(dt);
    const { ahead, turn, lift } = go;
    if (this.at.rampLength > 0) {
      this.noted = held ? 'anchor' : null;
      if (!((this.seated || this.auto) && lift > 0.3)) { m.v = m.c = m.w = 0; return; }
      // Up: the ramp comes in and she is off.
      this.place(null);
      this.lookIn = this.obstaclesIn = 0;
    }
    if (m.free) { this.cruise(m, m.free, dt, go); return; }
    const world = this.world();
    this.obstaclesIn -= dt;
    if (this.obstaclesIn <= 0) {
      this.obstaclesIn = OBSTACLES_EVERY_S;
      this.obstacles = this.readGround();
    }
    this.lookIn -= dt;
    if (this.lookIn <= 0) {
      this.lookIn = LOOK_EVERY_S;
      this.look(lift < -0.3);
    }
    const down = lift < -0.3;
    const site = down ? this.spot : null;
    const settle = !!site && !site.why && !m.lean.some(Boolean);
    const power = this.crew.manned('engineer') ? ENGINEER_BOOST : 1;
    const hands = this.crew.manned('copilot') ? COPILOT_BOOST : 1;
    // Near the ground and coming down, she straightens up and stops for the landing.
    const wantV = settle ? 0 : clamp(ahead > 0 ? ahead * SPEED_MAX : ahead * ASTERN_MAX, -ASTERN_MAX, this.slow);
    m.v = approach(m.v, wantV, THRUST * power * dt);
    m.w = approach(m.w, settle ? 0 : turn * TURN_MAX * hands, TWIST * hands * dt);
    const floor = settle ? site!.stand.pose.deckRadius : this.floor;
    // Ease onto the floor; below the floor, climb. High up she climbs and drops faster.
    const gap = m.r - floor;
    const most = Math.min(LIFT_HARD, LIFT_MAX * (lift > 0 ? power : 1) + Math.max(0, gap - LIFT_FREE_M) * LIFT_PER_M);
    let want = lift * most;
    want = Math.max(want, gap < 0 ? Math.min(LIFT_SHOVE, 1 - gap * 1.5) : -Math.max(gap * 1.2, settle ? 0.25 : 0));
    // Coming in from space faster than that, she brakes.
    if (m.c < -most) want = Math.max(want, -most);
    m.c = approach(m.c, want, (gap < 0 ? 4 : 1) * LIFT * power * dt);
    if (Math.abs(m.c) < 0.002 && want === 0) m.c = 0;
    advance(m, dt);
    if (settle && m.r <= floor + 0.03 && !m.v && !m.w) {
      const { stand, why } = landingAt(m.n, m.h, this.obstacles, world);
      if (!why) {
        m.r = stand.pose.deckRadius;
        m.c = 0;
        this.noted = null;
        this.auto = null;
        this.place({ pose: stand.pose, rampLength: stand.rampLength, world });
        return;
      }
    }
    this.noted = held ? 'anchor' : down && site?.why && gap < 3 ? site.why : null;
    // Above the last of the air she is free to point where she likes. The autopilot only goes there to leave.
    if (this.auto?.to.k !== m.world && m.r - world.radius > world.level && m.c > 0) {
      const { up, heading } = rigOf(m);
      m.free = { u: up, d: plus(scale(m.n, m.c), scale(m.h, m.v)), q: 0 };
      m.h = heading;
      m.c = 0;
      m.lean = NIL;
      this.climbHeld = lift > 0;
      this.brakeHeld = false;
    }
    this.place(null);
  }

  /** Out in space: turn and tip her any way, and she keeps the speed she has until told otherwise. */
  private cruise(m: Motion, free: NonNullable<Motion['free']>, dt: number, { ahead, turn, lift }: PilotInput): void {
    const held = this.anchored();
    const power = this.crew.manned('engineer') ? ENGINEER_BOOST : 1;
    const hands = this.crew.manned('copilot') ? COPILOT_BOOST : 1;
    const thrust = SPACE_THRUST + Math.max(0, m.v - SPACE_MAX) * DEEP_THRUST;
    m.w = approach(m.w, turn * TURN_MAX * hands, TWIST * hands * dt);
    free.q = approach(free.q, (this.climbHeld && !this.auto ? 0 : lift) * PITCH_MAX * hands, TWIST * hands * dt);
    if ((!this.seated && !this.auto) || held) m.v = approach(m.v, 0, thrust * dt);
    else if (Math.abs(ahead) > 0.1) {
      const was = m.v;
      if (!this.brakeHeld || this.auto) m.v += ahead * thrust * power * dt;
      if (was > 0 && m.v <= 0) { m.v = 0; this.brakeHeld = true; }
    }
    else if (Math.abs(m.v) < 1) m.v = 0;
    // Slower the nearer she is to a world, so there is always time to right herself.
    const { above } = nearestWorld(m.world, scale(m.n, m.r));
    const most = clamp(SPEED_MAX + above * SPACE_PER_M, SPEED_MAX, SPACE_MAX)
      + clamp((above - DEEP_FROM_M) * DEEP_PER_M, 0, DEEP_MAX - SPACE_MAX);
    m.v = clamp(m.v, -SPACE_ASTERN, most);
    advance(m, dt);
    this.noted = held ? 'anchor' : null;
    if (m.world === 'space' && m.r > SPACE_EDGE_M) {
      m.r = SPACE_EDGE_M;
      free.d = plus(free.d, m.n, -Math.max(0, dot(free.d, m.n)));
      this.noted = 'edge';
    }
    this.nearest(m, free);
    if (m.world === 'space') { this.place(null); return; }
    const world = WORLDS[m.world];
    if (m.r - world.radius < world.level - LEVEL_KEEP_M) this.straighten(m, free);
    this.place(null);
  }

  /** Reckon her from whichever world has her now, or from the stars when none does. */
  private nearest(m: Motion, free: NonNullable<Motion['free']>): void {
    const to = realmAt(m.world, scale(m.n, m.r));
    if (to === m.world) return;
    const rig = inWorld(rigOf(m), to);
    const way = wayIn(m.world, to, scale(m.n, m.r), free.d);
    m.world = to;
    m.r = Math.hypot(...rig.origin);
    m.n = norm(rig.origin);
    m.h = norm(rig.heading);
    free.u = norm(tangentAt(rig.up, m.h));
    free.d = way;
  }

  /** Low enough over a world to have a down: she rights herself, keeping the way she has on. */
  private straighten(m: Motion, free: NonNullable<Motion['free']>): void {
    const right = turnTo(free.u, m.n, starboardOf(free.u, m.h));
    const h = norm(tangentAt(spun(m.h, right), m.n));
    m.lean = scale(right, -1);
    m.h = h;
    m.c = clamp(dot(free.d, m.n), -LIFT_HARD, LIFT_HARD);
    m.v = clamp(dot(free.d, h), -ASTERN_MAX, SPEED_MAX);
    m.free = null;
    this.lookIn = this.obstaclesIn = 0;
  }

  /** What is under her and ahead: how low she may be, how fast she may go, and whether she could land. */
  private look(down: boolean): void {
    const m = this.motion;
    const world = this.world();
    const fast = clamp((Math.abs(m.v) - 2) / 8, 0, 1);
    const room = BELLY_T + HOVER_M + (CRUISE_M - HOVER_M) * fast;
    const pose = poseOf(m);
    const tops = this.nearby(m);
    const heightAt = (x: number, z: number) => world.surface(norm(shipToEarth(pose, x, 0, z)));
    let under = -Infinity;
    for (let z = BOW_Z - 6; z <= STERN_Z + 2; z += 4) for (const x of [-6, 0, 6]) under = Math.max(under, heightAt(x, z));
    for (const o of tops) if (Math.abs(o.x) < 10 && o.z > BOW_Z - 9 && o.z < STERN_Z + 3) under = Math.max(under, o.top);
    this.floor = world.radius + under + room;
    // Rising ground ahead: climb in good time, and slow down if there is not enough.
    this.slow = SPEED_MAX;
    if (m.v > 1) {
      const reach = Math.max(30, m.v * LOOK_AHEAD_S);
      for (let d = 10; d <= reach; d += 10) {
        const z = BOW_Z - 6 - d;
        let top = Math.max(heightAt(-6, z), heightAt(0, z), heightAt(6, z));
        for (const o of tops) if (Math.abs(o.x) < 10 && Math.abs(o.z - z) < 7) top = Math.max(top, o.top);
        const rise = world.radius + top + room - m.r;
        if (rise <= 0) continue;
        const inTime = (d * LIFT_MAX * 0.8) / rise;
        this.slow = Math.max(3, Math.min(this.slow, inTime));
        // By now she must have climbed enough to clear it at her best climb.
        this.floor = Math.max(this.floor, world.radius + top + room - (Math.max(0, d - 10) / Math.max(1, m.v)) * LIFT_MAX * 0.8);
      }
    }
    this.spot = down && Math.abs(m.v) < 6 && m.r - world.radius - under < LANDING_FROM_M ? landingAt(m.n, m.h, this.obstacles, world) : null;
  }

  private nearby(m: Motion): { x: number; z: number; top: number }[] {
    const { radius } = this.world();
    const near = Math.cos(260 / radius);
    const pose = { ...poseOf(m), deckRadius: radius };
    const out: { x: number; z: number; top: number }[] = [];
    for (const o of this.obstacles) {
      if (dot(o.n, m.n) < near) continue;
      const p = earthToShip(pose, o.n.map((x) => x * radius) as Vec3);
      out.push({ x: p.x, z: p.z, top: o.top });
    }
    return out;
  }

  /** Someone else flies her, or she hovers: follow the last word on where she is. */
  private follow(w: RavenWire, dt: number, now: number): void {
    if (w.l > 0 && this.stood && this.heard === w.n) return;
    this.heard = w.n;
    const m = reckon(w, now);
    if (this.ease) {
      const k = Math.exp(-dt / EASE_S);
      const { off, turn } = this.ease;
      this.ease = Math.hypot(...off) < 1e-3 && Math.hypot(...turn) < 1e-5 ? null : { off: scale(off, k), turn: scale(turn, k) };
    }
    if (this.ease) {
      const { off, turn } = this.ease;
      const p = plus(scale(m.n, m.r), off);
      m.r = Math.hypot(...p);
      m.n = norm(p);
      m.h = norm(spun(m.h, turn));
      if (m.free) m.free.u = norm(tangentAt(spun(m.free.u, turn), m.h));
      else m.h = norm(tangentAt(m.h, m.n));
    }
    if (now - w.t > PILOT_SILENT_S) {
      m.v = m.c = m.w = 0;
      if (m.free) Object.assign(m.free, { d: NIL, q: 0 });
    }
    this.motion = m;
    this.place(w.l > 0 ? { pose: poseOf(m), rampLength: w.l, world: this.world() } : null);
  }

  /** Everyone aboard goes with her as one rigid piece; the pilot is held at the controls. */
  private carry(physics: Pick<UqrcPhysics, 'getBody'>, riders: Passenger[], old: ShipPose, next: ShipPose): void {
    const earth = getEarthPose();
    const shut = this.at.rampLength === 0;
    for (const p of riders) {
      const body = physics.getBody(p.id);
      if (!body) continue;
      const bunk = p.id === this.selfId() ? this.crew.myBunk() : null;
      const rope = p.id === this.selfId() ? this.rope : null;
      const pinned = !!bunk || !!rope || (this.seated && p.id === this.selfId());
      if (rope) [p.x, p.y, p.z] = rope.at;
      else if (pinned) Object.assign(p, { ...(bunk ? spotOf(bunk).lie : HELM), y: 0 });
      // The ramp is coming in: whoever stood on it is indoors now.
      else if (shut && !p.out && p.z > STERN_Z - 0.4) Object.assign(p, { y: Math.max(0, p.y), z: STERN_Z - 0.4 });
      else if (old === next) continue;
      const w = this.standOn(p);
      body.pos[0] = w[0]; body.pos[1] = w[1]; body.pos[2] = w[2];
      if (pinned) body.vel[0] = body.vel[1] = body.vel[2] = 0;
      if (body.local) {
        const l = quatRotate(earth.invSpinQuat, [w[0] - earth.center[0], w[1] - earth.center[1], w[2] - earth.center[2]]);
        body.local[0] = l[0]; body.local[1] = l[1]; body.local[2] = l[2];
      }
      if (body.footing?.id === 'the-raven' || body.footing?.id === ROPE_FOOTING) body.footing.now = [p.x, p.y + BODY_LIFT_M, p.z];
    }
  }

  /** Nobody aboard for long enough, and nobody online on her anchor: she goes home by herself. Outside on a rope is aboard. */
  private mind(dt: number, now: number, attended: boolean): void {
    if (this.voyage() === null || attended || this.flownByOther(now) || this.boarding || this.held(now)) { this.alone = 0; return; }
    this.alone += dt;
    if (this.alone > this.homeAfter()) this.goHome(now);
  }
  /** How long (s) she waits here without a crew. */
  private homeAfter(): number {
    const beside = this.motion.world === 'earth' && dot(this.motion.n, this.berth.pose.up) > Math.cos(BESIDE_BERTH_M / EARTH_RADIUS);
    return this.at.rampLength === 0 || this.motion.world !== 'earth' ? HOME_FROM_AIR_S : beside ? HOME_FROM_BERTH_S : HOME_FROM_LAND_S;
  }

  // ── A reload on the way ───────────────────────────────────────────

  private remember(): void {
    const at = Date.now();
    if (at - this.savedAt < 2000) return;
    this.savedAt = at;
    try {
      if (this.self && this.berthed) localStorage.setItem(PLACE_KEY, JSON.stringify({ at, ...this.berthed }));
      if (this.voyage() === null) {
        if (!this.lapsed) localStorage.removeItem(STORE_KEY);
      } else localStorage.setItem(STORE_KEY, JSON.stringify({ at, wire: this.wire, spot: this.self?.out ? REBOARD_SPOT : this.self ?? this.boarding, supplies: this.supplies.wire(), alone: this.alone, anchor: this.anchor.wire(this.voyage()), held: this.onAnchor() }));
    } catch { /* storage full or blocked */ }
  }

  /** Remember your place in this voyage; walking off while she stands gives it up. */
  private keepPlace(dt: number): void {
    const s = this.voyage();
    if (this.self && s !== null) {
      this.leftFor = 0;
      this.berthed = { s, j: this.crew.joinedAt() ?? 0, spot: this.self.out ? REBOARD_SPOT : { x: this.self.x, y: Math.max(0, this.self.y), z: Math.min(STERN_Z - 0.5, this.self.z) } };
    } else if (this.leftFor !== null) {
      // In the air nobody walks off, and from another world nobody walks home: whatever took you, you may come back.
      if (this.at.rampLength === 0 || this.motion.world !== 'earth') this.leftFor = null;
      else if ((this.leftFor += dt) > ASHORE_S) {
        this.leftFor = null;
        this.forgetPlace();
      }
    }
  }

  /** You were aboard for this voyage, dropped out, and there is room to come back. */
  canReturn(): boolean {
    const s = this.voyage();
    // Walking about on the world she stands on, you have her ramp.
    if (this.walk && this.stood && this.motion.world === this.walk.world) return false;
    return !!this.berthed && s === this.berthed.s && !this.self && !this.boarding && this.leftFor === null && this.crew.othersAboard() < CREW_MAX;
  }
  comeBack(): void {
    if (!this.canReturn()) return;
    this.boarding = this.berthed!.spot;
    this.boardingFor = 5;
    this.crew.keepPlace(this.berthed!.j);
  }
  forgetPlace(): void {
    this.berthed = null;
    this.boarding = null;
    this.savedAt = 0;
    try { localStorage.removeItem(PLACE_KEY); } catch { /* blocked */ }
  }

  /** Pick up where this device left her, if that was a moment ago. */
  recall(now = getEarthPoseTime()): void {
    this.pot.recall(now);
    this.cat.recall(now);
    this.calendar.recall(now);
    try {
      const p = JSON.parse(localStorage.getItem(PLACE_KEY) ?? 'null') as { at?: number; s?: unknown; j?: unknown; spot?: unknown } | null;
      const spot = decodeAboard(p?.spot);
      if (p && spot && isNum(p.at) && isNum(p.s) && isNum(p.j) && Date.now() - p.at < PLACE_MS) this.berthed = { s: p.s, j: p.j, spot };
    } catch { /* nothing usable */ }
    try {
      const saved = JSON.parse(localStorage.getItem(STORE_KEY) ?? 'null') as { at?: number; wire?: unknown; spot?: unknown; supplies?: unknown; alone?: unknown; anchor?: unknown; held?: unknown } | null;
      const spot = decodeAboard(saved?.spot);
      const w = decodeRaven(saved?.wire, now);
      if (!saved || !isNum(saved.at) || !w || w.o || (this.wire && !newer(w, this.wire))) return;
      // On her anchor, you held her for as long as you were anywhere in SWARM.
      const gone = Math.max(0, Date.now() - Math.max(saved.at, saved.held ? lastOnline() : 0)) / 1000;
      const alone = isNum(saved.alone) ? clamp(saved.alone, 0, HOME_FROM_LAND_S) + gone : gone;
      const onEarth = w.l > 0 && !w.k;
      if (onEarth ? gone * 1000 > (spot ? PLACE_MS : REMEMBER_MS) : alone > HOME_FROM_AIR_S) {
        const down = decodeAnchor(saved.anchor, now);
        const crew = down && down.s === w.s && !down.u ? down.p.filter((id) => id !== this.peerId() && id !== this.selfId()) : [];
        if (crew.length) this.lapsed = { crew, after: ADRIFT_WAIT_S, resume: (at) => this.resume(saved, w, spot, 0, at) };
        if (spot || saved.held) this.missed = crew.length ? CREW_WAIT_S : ADRIFT_WAIT_S;
        return;
      }
      this.resume(saved, w, spot, alone, now);
    } catch { /* nothing usable */ }
  }
  private resume(saved: { at?: number; supplies?: unknown; anchor?: unknown }, w: RavenWire, spot: AboardWire | null, alone: number, now: number): void {
    if (!spot) this.alone = alone;
    this.anchor.hear(saved.anchor, now);
    this.wire = { ...w, m: 0 };
    this.supplies.hear(saved.supplies, now);
    this.ease = null;
    this.boarding = spot;
    this.boardingFor = 20;
    const away = (Date.now() - saved.at!) / 1000;
    if (spot && away > ADRIFT_FROM_S) this.adrift = { since: now - away, wait: ADRIFT_WAIT_S };
    if (this.boarding && this.berthed?.s === w.s) this.crew.keepPlace(this.berthed.j);
  }
  /** Back after she should have gone home: she is still out if another of the crew on her anchor is online, on whatever page. */
  private findCrew(dt: number, now: number): void {
    if (this.missed !== null) this.missed -= dt;
    const l = this.lapsed;
    if (!l) return;
    l.after -= dt;
    // Any word of her, or a new voyage, is newer than ours.
    if (this.wire || l.after < ADRIFT_WAIT_S - CREW_WAIT_S) this.lapsed = null;
    else if (l.after <= 0 && l.crew.some((id) => this.online(id))) {
      this.lapsed = this.missed = null;
      l.resume(now);
    }
  }

  /** You were aboard when the page closed: be there again, not in the village. */
  private reboard(physics: Pick<UqrcPhysics, 'getBody'>, dt: number): void {
    if (this.adrift && this.self && (this.adrift.wait -= dt) <= 0) {
      const since = this.voyage();
      if (since !== null && !this.crew.othersAboard()) this.supplies.pause(this.adrift.since, since, getEarthPoseTime());
      this.adrift = null;
    }
    if (this.canReturn() && !this.walk && physics.getBody(this.selfId())) this.comeBack();
    if (!this.boarding) return;
    this.boardingFor -= dt;
    if (this.voyage() !== null && this.crew.othersAboard() >= CREW_MAX) {
      this.boarding = null;
      this.refused++;
    } else if (this.voyage() !== null
      && this.set(physics, { ...this.boarding, y: Math.max(0, this.boarding.y), z: Math.min(STERN_Z - 0.5, this.boarding.z) })) {
      this.boarding = null;
    } else if (this.boardingFor < 0) this.boarding = null;
  }


  // ── The tavern door (tavernDoor.ts) ───────────────────────────────

  /** Every place aboard is someone else's, so there is none for you. */
  full(): boolean {
    return !this.self && this.crew.othersAboard() >= CREW_MAX;
  }

  /** The player steps aboard at `spot`, wherever she is, facing the bow. */
  stepAboard(physics: PlacementPhysics, spot: AboardWire): boolean {
    if (this.full() || !this.set(physics, spot)) return false;
    this.self = { id: this.selfId(), ...spot };
    this.aboardNow.add(this.selfId());
    this.fromTavern = true;
    this.walk = null;
    this.lastAngle = null;
    this.faceAshore = null;
    this.faceBow = true;
    return true;
  }

  /** The player has just been set down ashore: turn their view to `face`. */
  steppedAshore(face: number): void {
    this.goAshore();
    this.faceBow = false;
    this.faceAshore = face;
  }

  // ── Drawing and the view ──────────────────────────────────────────

  /** Where to draw her, `k` (0..1) of the way from the last physics tick to this one: the same blend as bodies. */
  sample(k: number): DrawnPose {
    const b = this.rig;
    const a = inWorld(this.before, b.world);
    const up = norm(lerp(a.up, b.up, k));
    const heading = norm(tangentAt(lerp(a.heading, b.heading, k), up));
    const at = inWorld({ world: b.world, origin: lerp(a.origin, b.origin, k), up, heading }, 'earth');
    this.drawn = { origin: at.origin, up: at.up, heading: at.heading, starboard: starboardOf(at.up, at.heading) };
    return this.drawn;
  }

  drawing = (): DrawnPose => this.drawn ?? this.sample(1);

  /**
   * The camera turns with the ship you stand in. `ahead` and `right` are the
   * camera's level axes (world). Returns how far to turn it this frame (rad),
   * and the view that faces the bow while you settle at the controls or steer.
   */
  viewTurn(ahead: Vec3, right: Vec3): { turn: number; face: number | null } {
    if (!this.self) {
      this.lastAngle = null;
      this.faceBow = false;
      return { turn: 0, face: this.faceAshore };
    }
    const h = quatRotate(getEarthPose().spinQuat, this.drawing().heading);
    const angle = Math.atan2(dot(h, right), dot(h, ahead));
    const last = this.lastAngle ?? angle;
    this.lastAngle = angle;
    const turn = Math.atan2(Math.sin(last - angle), Math.cos(last - angle));
    return { turn, face: this.faceBow || this.steering() ? -angle : null };
  }

  /**
   * Where the pilot sees from (Earth-local): outside the bow window, ahead of
   * her beak, with nothing of her in the way; or, `behind`, back and above the whole
   * ship, swinging round her with the view (`ahead`, world). Never under the ground.
   * `narrow`: a phone held upright needs more room for her.
   */
  pilotEye(ahead: Vec3, behind: boolean, narrow = false): Vec3 {
    const d = this.drawing();
    if (!behind) return plus(plus(d.origin, d.up, EYE_BOW.y), d.heading, -EYE_BOW.z);
    const way = quatRotate(getEarthPose().invSpinQuat, ahead);
    const eye = plus(plus(d.origin, d.up, EYE_OUT.up), way, narrow ? -EYE_OUT.narrow : -EYE_OUT.back);
    const world = this.world();
    const frame = world.frame();
    const p = toFrame(frame, eye);
    const n = norm(p);
    const low = world.radius + world.surface(n) + EYE_OUT.clear;
    return Math.hypot(...p) >= low ? eye : fromFrame(frame, scale(n, low));
  }

  /** How far to tip the pilot's view down (rad) so that the edge of the world below stays in it, when she is high and upright. */
  horizonTip(): number {
    const d = this.drawing();
    const world = this.world();
    const frame = world.frame();
    const p = toFrame(frame, d.origin);
    const r = Math.hypot(...p);
    const up = plus(toFrame(frame, plus(d.origin, d.up, 1)), p, -1);
    if (r <= world.radius || dot(up, norm(p)) < 0.9) return 0;
    return clamp(Math.acos(world.radius / r) - TIP_FROM, 0, TIP_MAX);
  }

  faced(): void {
    this.faceBow = false;
    this.faceAshore = null;
  }
  /** The view was measured afresh: start counting her turns from here. */
  viewKept(): void { this.lastAngle = null; }
}

/** The pilot's eye (m, ship frame): off the tip of her beak, and out behind the ship. */
const EYE_BOW = { y: 2, z: BOW_Z - 7.5 };
/** The horizon may sink this far (rad) below the middle before the view tips after it, and by no more than the second: the way ahead stays in sight. */
const TIP_FROM = (22 * Math.PI) / 180;
const TIP_MAX = (28 * Math.PI) / 180;
const EYE_OUT = { up: 9, back: 38, narrow: 58, clear: 2 };

const spotOf = (id: BunkId) => BUNK_SPOTS.find((b) => b.id === id)!;

// ── The one Raven of this world ─────────────────────────────────────

let raven: RavenFlight | null = null;
const watchers = new Set<() => void>();

/** Null until the ship is in the world (switched off, or no berth). */
export const getRaven = (): RavenFlight | null => raven;

/** Put her in the world. Returns the way to take her out again. */
export function launchRaven(selfId: () => string, peerId: () => string, online?: (peerId: string) => boolean): (() => void) | null {
  const berth = getRavenBerth();
  if (!berth) return null;
  const made = new RavenFlight(berth, selfId, peerId, online);
  made.recall();
  raven = made;
  const off = made.subscribe(() => watchers.forEach((fn) => fn()));
  watchers.forEach((fn) => fn());
  return () => {
    off();
    if (raven === made) raven = null;
    watchers.forEach((fn) => fn());
  };
}

export function subscribeRaven(fn: () => void): () => void {
  watchers.add(fn);
  return () => { watchers.delete(fn); };
}

export const isPilotingRaven = (): boolean => raven?.piloting() ?? false;
export const isRavenAnchored = (): boolean => raven?.anchored() ?? false;
export const isRavenInSpace = (): boolean => raven?.inSpace() ?? false;
/** Joined to another person's device, with a crewmate aboard: the only time a task pays. */
export const inCompany = (): boolean => isOnlinePlay() && (raven?.crew.othersAboard() ?? 0) > 0;
export const isOnRope = (): boolean => raven?.onRope() ?? false;
