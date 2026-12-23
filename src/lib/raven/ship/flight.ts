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
 * - She is always level. She climbs over rising ground and treetops by
 *   herself, and lands only on dry, fairly flat ground with room for her.
 * - With nobody aboard she flies herself home to the berth after a while.
 * - Whoever stands aboard moves with her as one rigid piece each physics tick,
 *   so walking about in flight is the same as on the ground. They send where
 *   on her deck they stand (`rd`), and others draw them there.
 * - A sleeper is held in their bunk as the pilot is at the controls, in the
 *   air or on the ground, until they get up.
 * - She has seven places (`crew.ts`). An eighth is set down at the foot of the
 *   ramp. Whoever drops out on the way may come back to the same voyage.
 */
import {
  ATMOSPHERE_RADIUS, BODY_SHELL_RADIUS, EARTH_RADIUS, FOOT_CUSHION, earthLocalToWorld, getEarthPose, getEarthPoseTime,
  quatRotate, worldPosToLocalNormal, type Vec3,
} from '@/lib/brain/earth';
import { blockWorldPos, getBuilderBlockEngine } from '@/lib/brain/builderBlockEngine';
import { groundElevationAt } from '@/lib/brain/groundHeight';
import { deckElevationAt } from '@/lib/brain/sea/deckSupport';
import { starboardOf, travel } from '@/lib/brain/sea/dockSite';
import type { UqrcPhysics } from '@/lib/brain/uqrcPhysics';
import { waterLevelAt } from '@/lib/brain/waterLevel';
import { BELLY_T, earthToShip, getRavenBerth, shipToEarth, standAt, type Berth, type ShipPose, type Stand } from './berth';
import { COPILOT_BOOST, CREW_MAX, ENGINEER_BOOST, RavenCrew, type Course, type CrewWire } from './crew';
import { StewPot, type PotWire } from './stewPot';
import { BOW_Z, BUNK_SPOTS, CEILING, HELM, STERN_Z, hullHalfWidthAt, type BunkId } from './shipLayout';

// ── Wire format ─────────────────────────────────────────────────────

/** Her state, as sent in presence. */
export interface RavenWire {
  /** Epoch: goes up each time someone takes the controls or she goes home. */
  e: number;
  /** Peer id of whoever wrote this state. */
  b: string;
  /** 1 while they are at the controls. */
  m: 0 | 1;
  /** Under her origin (Earth-local unit normal), and her heading (unit tangent). */
  n: Vec3;
  h: Vec3;
  /** Her deck's distance from the Earth's centre (m). */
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
}

/** Where a player stands aboard, in the ship frame. */
export interface AboardWire { x: number; y: number; z: number }

const round = (x: number, d: number) => Math.round(x * d) / d;
const vec = (v: Vec3): Vec3 => [round(v[0], 1e8), round(v[1], 1e8), round(v[2], 1e8)];
const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const isUnit = (v: unknown): v is Vec3 =>
  Array.isArray(v) && v.length === 3 && v.every(isNum) && Math.abs(Math.hypot(v[0], v[1], v[2]) - 1) < 1e-3;
const within = (x: unknown, low: number, high: number): x is number => isNum(x) && x >= low && x <= high;

/** Room for the epoch and clock of a peer whose clock runs a little ahead (s). */
const AHEAD_S = 10;

/** Validate her state from the network. */
export function decodeRaven(raw: unknown, now: number): RavenWire | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  if (typeof o.b !== 'string' || !o.b || o.b.length >= 128) return null;
  if (!within(o.e, 1, (now + AHEAD_S) * 10) || !within(o.t, 0, now + AHEAD_S) || !within(o.s, 0, now + AHEAD_S)) return null;
  if (!isUnit(o.n) || !isUnit(o.h) || Math.abs(dot(o.n, o.h)) > 1e-3) return null;
  if (!within(o.r, EARTH_RADIUS - 5, EARTH_RADIUS + 2000)) return null;
  if (!within(o.v, -SPEED_MAX, SPEED_MAX) || !within(o.c, -LIFT_HARD, LIFT_HARD) || !within(o.w, -2, 2) || !within(o.l, 0, 25)) return null;
  return {
    e: o.e, b: o.b, m: o.m === 1 ? 1 : 0, n: norm(o.n), h: norm(tangentAt(o.h, o.n)), r: o.r, v: o.v, c: o.c, w: o.w, l: o.l, t: o.t, s: o.s,
    ...(o.o === 1 ? { o: 1 as const } : {}),
  };
}

export function decodeAboard(raw: unknown): AboardWire | null {
  if (!raw || typeof raw !== 'object') return null;
  const { x, y, z } = raw as Record<string, unknown>;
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
/** Climb and descent (m/s), and how hard she may shove herself up off a hill. */
export const LIFT_MAX = 12;
const LIFT_HARD = 30;
export const TURN_MAX = 0.55;
/** How fast she answers the controls: m/s², m/s², rad/s². */
const THRUST = 9;
const LIFT = 9;
const TWIST = 0.9;
/** Space comes in a later phase: she keeps to the air, this high (m) above the sea, or just over higher ground. */
export const HEIGHT_MAX = Math.round((ATMOSPHERE_RADIUS - EARTH_RADIUS) * 0.9);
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
/** With nobody aboard, how long (s) before she goes home: from the air, from the ground, and beside her berth. */
export const HOME_FROM_AIR_S = 120;
export const HOME_FROM_LAND_S = 20 * 60;
const HOME_FROM_BERTH_S = 15;
const BESIDE_BERTH_M = 18;
/** News that she is home is passed on this long (s). */
const HOME_NEWS_S = 60;
/** A reload within this long (ms) finds her where she was. */
const REMEMBER_MS = 15 * 60 * 1000;
const STORE_KEY = 'raven-flight-v1';
/** Your place in a voyage you dropped out of, kept while that voyage lasts, up to a day (ms). */
const PLACE_KEY = 'raven-place-v1';
const PLACE_MS = 24 * 60 * 60 * 1000;
/** Ashore this long (s) beside her while she stands, you have left the voyage. */
const ASHORE_S = 2;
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

interface Motion { n: Vec3; h: Vec3; r: number; v: number; c: number; w: number }

/** Her course for `dt` seconds with the controls held as they are. */
function advance(m: Motion, dt: number): void {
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
  const m: Motion = { n: w.n, h: w.h, r: w.r, v: w.v, c: w.c, w: w.w };
  if (w.l > 0 || (!w.v && !w.c && !w.w)) return m;
  const run = clamp(now - w.t, 0, PILOT_SILENT_S);
  const steps = Math.ceil(run / 0.1);
  for (let i = 0; i < steps; i++) advance(m, run / steps);
  return m;
}

const poseOf = (m: Motion): ShipPose => ({ up: m.n, heading: m.h, starboard: starboardOf(m.n, m.h), deckRadius: m.r });

export interface PilotInput {
  /** Each −1..1: ahead, to starboard, up. */
  ahead: number;
  turn: number;
  lift: number;
}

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

function readObstacles(): Obstacle[] {
  const out: Obstacle[] = [];
  const pose = getEarthPose();
  for (const b of getBuilderBlockEngine().listBlocks()) {
    const height = obstacleHeight(b.kind);
    if (!height) continue;
    const n = worldPosToLocalNormal(blockWorldPos(b), pose);
    out.push({ n, top: groundElevationAt(n) + Math.max(0, b.upOffset) + height });
  }
  return out;
}

/** Whoever walks, swims or stands: the player and everyone they can see. */
type Passenger = { id: string; x: number; y: number; z: number };

export const PILOT_NOTES = {
  room: 'No room to land here: something is in the way. Find open ground.',
  steep: 'Too steep to land here. Find flatter ground.',
  wet: 'She can’t stand in the water. Find dry ground.',
  high: 'The edge of the air. That is as high as she goes for now.',
} as const;
export type PilotNote = keyof typeof PILOT_NOTES | null;

/** Is there room, on dry level ground, for her to stand? */
export function landingAt(n: Vec3, h: Vec3, obstacles: readonly Obstacle[]): { stand: Stand; why: PilotNote } {
  const stand = standAt(n, h);
  const { pose } = stand;
  const clear = Math.cos(45 / EARTH_RADIUS);
  const blocked = obstacles.some((o) => {
    if (dot(o.n, n) < clear) return false;
    const p = earthToShip(pose, o.n.map((x) => x * EARTH_RADIUS) as Vec3);
    return p.z > BOW_Z - 7 && p.z < STERN_Z + stand.rampLength + 1 && Math.abs(p.x) < (p.z > STERN_Z ? 2.6 : 8.5);
  });
  // A jetty, a boat or a rooftop is not ground.
  const onDeck = [BOW_Z, -8, 2, STERN_Z].some((z) => deckElevationAt(norm(shipToEarth(pose, 0, 0, z)), undefined, 'the-raven') > -Infinity);
  const why = blocked || onDeck ? 'room'
    : stand.low < waterLevelAt(n) + 0.3 ? 'wet'
    : stand.high - stand.low > LANDING_SPAN_M || stand.rampLength > LANDING_RAMP_M ? 'steep'
    : null;
  return { stand, why };
}

// ── The Raven ───────────────────────────────────────────────────────

/** Her pose for drawing: her origin and axes, Earth-local, between two physics ticks. */
export interface DrawnPose { origin: Vec3; up: Vec3; heading: Vec3; starboard: Vec3 }

const lerp = (a: Vec3, b: Vec3, k: number): Vec3 => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];

export class RavenFlight {
  readonly berth: Berth;
  private at: Berth;
  private before: ShipPose;
  /** The latest state known, or null while she has not left her berth. */
  private wire: RavenWire | null = null;
  /** True while this device moves her: at the controls, or coasting to a stop after. */
  private mine = false;
  private motion: Motion;
  private ease: { dn: Vec3; dh: number; dr: number } | null = null;
  private seated = false;
  private input: PilotInput = { ahead: 0, turn: 0, lift: 0 };
  private noted: PilotNote = null;
  private floor = 0;
  private slow = SPEED_MAX;
  private spot: { stand: Stand; why: PilotNote } | null = null;
  private obstacles: Obstacle[] = [];
  private lookIn = 0;
  private obstaclesIn = 0;
  private alone = 0;
  private self: Passenger | null = null;
  private boarding: AboardWire | null = null;
  private boardingFor = 0;
  private savedAt = 0;
  private listeners = new Set<() => void>();
  private lastAngle: number | null = null;
  private faceBow = false;
  /** Ashore: the way to turn the view (rad from the village's north, to the left), after the tavern door. */
  private faceAshore: number | null = null;
  private drawn: DrawnPose | null = null;
  readonly crew = new RavenCrew();
  /** The galley's stew pot. */
  readonly pot = new StewPot();
  private berthed: Place | null = null;
  private leftFor: number | null = null;
  private refused = 0;
  private called: { at: number; why: PilotNote } | null = null;

  constructor(berth: Berth, private selfId: () => string, private peerId: () => string = selfId) {
    this.berth = berth;
    this.at = berth;
    this.before = berth.pose;
    this.motion = { n: berth.pose.up, h: berth.pose.heading, r: berth.pose.deckRadius, v: 0, c: 0, w: 0 };
  }

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  };
  private emit(): void { for (const fn of this.listeners) fn(); }

  /** Where she is now: the frame of her decks and walls. */
  now = (): Berth => this.at;
  /** Where she stands, while she stands. */
  landed = (): Berth | null => (this.at.rampLength > 0 ? this.at : null);
  piloting = (): boolean => this.seated;
  /** When this voyage began (shared clock, s), or null while she is home. */
  voyage = (): number | null => (this.wire && !this.wire.o ? this.wire.s : null);
  /** Is the player aboard, and where? */
  aboard = (): Passenger | null => this.self;
  note = (): PilotNote => this.noted;

  /** Ground speed and climb (m/s), and height of her belly over what is below (m). */
  readout(): { speed: number; climb: number; height: number; landed: boolean } {
    const { v, c, r, n } = this.motion;
    return { speed: Math.abs(v), climb: c, height: Math.max(0, r - BELLY_T - EARTH_RADIUS - surfaceAt(n)), landed: this.at.rampLength > 0 };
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
      this.called = { at: now, why: landingAt(this.motion.n, this.motion.h, this.mine ? this.obstacles : readObstacles()).why };
    }
    return this.called.why;
  }

  // ── Sleeping, and going home ──────────────────────────────────────

  /** Lie down in a bunk nobody else has. */
  lieDown(id: BunkId, now = getEarthPoseTime()): boolean {
    return !this.seated && !!this.self && this.crew.take(id, now);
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
    this.crew.leaveShip();
    this.self = null;
    this.leftFor = null;
    this.forgetPlace();
  }

  setInput(input: PilotInput): void { this.input = input; }

  // ── Taking and leaving the controls ───────────────────────────────

  takeControls(now = getEarthPoseTime()): boolean {
    if (this.seated) return true;
    if (!this.self || this.flownByOther(now)) return false;
    this.seated = true;
    this.crew.leavePost();
    this.faceBow = true;
    this.input = { ahead: 0, turn: 0, lift: 0 };
    this.noted = null;
    this.own(now, this.voyage() ?? now);
    this.emit();
    return true;
  }

  /** Start a new epoch written by this device, from where she is shown now. */
  private own(now: number, since: number): void {
    const { pose, rampLength } = this.at;
    if (!this.mine) this.motion = { n: pose.up, h: pose.heading, r: pose.deckRadius, v: this.wire?.l ? 0 : this.motion.v, c: this.motion.c, w: this.motion.w };
    this.mine = true;
    this.ease = null;
    this.obstaclesIn = 0;
    this.lookIn = 0;
    this.wire = this.write(now, Math.max((this.wire?.e ?? 0) + 1, Math.floor(now * 10)), since, rampLength);
  }

  private write(now: number, e: number, s: number, l: number): RavenWire {
    const { n, h, r, v, c, w } = this.motion;
    return {
      e, b: this.peerId(), m: this.seated ? 1 : 0, n: vec(n), h: vec(h), r: round(r, 1e4),
      v: round(v, 1e4), c: round(c, 1e4), w: round(w, 1e5), l: round(l, 1e3), t: round(now, 1e4), s,
    };
  }

  leaveControls(now = getEarthPoseTime()): void {
    if (!this.seated) return;
    this.seated = false;
    this.input = { ahead: 0, turn: 0, lift: 0 };
    this.noted = null;
    // Never left the berth: nothing began.
    if (this.at === this.berth) this.goHome(now);
    this.emit();
  }

  private goHome(now: number): void {
    const { pose, rampLength } = this.berth;
    this.motion = { n: pose.up, h: pose.heading, r: pose.deckRadius, v: 0, c: 0, w: 0 };
    this.seated = false;
    this.wire = { ...this.write(now, Math.max((this.wire?.e ?? 0) + 1, Math.floor(now * 10)), this.wire?.s ?? now, rampLength), o: 1 };
    this.mine = false;
    this.ease = null;
    this.alone = 0;
    this.place(this.berth);
  }

  private place(next: Berth): void {
    const changed = next.rampLength !== this.at.rampLength || (next.rampLength > 0 && next.pose !== this.at.pose);
    this.at = next;
    if (changed) this.emit();
  }

  // ── The network ───────────────────────────────────────────────────

  /** What to put in this player's presence. */
  presence(): { rv?: RavenWire; rd?: AboardWire & Partial<CrewWire>; rc?: Course; rk?: PotWire } | undefined {
    const w = this.wire;
    if (!w && !this.self) return undefined;
    const out: { rv?: RavenWire; rd?: AboardWire & Partial<CrewWire>; rc?: Course; rk?: PotWire } = {};
    if (w) out.rv = w;
    if (this.self) {
      out.rd = { x: round(this.self.x, 1e3), y: round(this.self.y, 1e3), z: round(this.self.z, 1e3), ...this.crew.wire() };
      const course = this.crew.courseWire();
      if (course && this.voyage() !== null) out.rc = course;
      const pot = this.pot.wire();
      if (pot) out.rk = pot;
    }
    return out;
  }

  /** Worth sending three times a second? */
  lively(): boolean {
    return this.mine || (!!this.self && !!this.wire && !this.wire.o);
  }

  /**
   * Another player's word on where she is, and where they stand aboard.
   * Returns the world position to draw them at when they are aboard. `from` is their peer id.
   */
  hear(raw: unknown, now = getEarthPoseTime(), from?: string): [number, number, number] | null {
    const { rv, rd, rc, rk } = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    if (from) this.crew.hear(from, rd, rc, now);
    this.pot.hear(rk, now);
    if (!raw || typeof raw !== 'object') return null;
    const w = decodeRaven(rv, now);
    if (w && (!this.wire || newer(w, this.wire)) && (!w.o || now - w.t < HOME_NEWS_S)) this.take(w, now);
    const spot = this.voyage() === null ? null : decodeAboard(rd);
    return spot && this.standOn(spot);
  }

  private take(w: RavenWire, now: number): void {
    // Someone who can't see that you are aboard sent her home: she stays.
    if (w.o && this.self && this.wire && !this.wire.o) {
      const since = this.wire.s;
      this.wire = { ...this.wire, e: w.e };
      this.own(now, since);
      return;
    }
    const lost = this.seated;
    this.seated = false;
    this.mine = false;
    this.wire = w;
    const to = reckon(w, now);
    const shown = this.at.pose;
    const off = tangentAt([shown.up[0] - to.n[0], shown.up[1] - to.n[1], shown.up[2] - to.n[2]], to.n);
    const h = norm(tangentAt(shown.heading, to.n));
    // Hand over from where she is shown without a jump, unless it is another place altogether.
    this.ease = w.o || w.l > 0 || Math.hypot(...off) * EARTH_RADIUS > 80 ? null
      : { dn: off, dh: Math.atan2(dot(h, starboardOf(to.n, to.h)), dot(h, to.h)), dr: shown.deckRadius - to.r };
    if (lost) this.emit();
  }

  private standOn(p: AboardWire): [number, number, number] {
    const q = shipToEarth(this.at.pose, p.x, p.y, p.z);
    const r = Math.hypot(q[0], q[1], q[2]);
    const k = (r + BODY_SHELL_RADIUS - EARTH_RADIUS + FOOT_CUSHION) / r;
    return earthLocalToWorld([q[0] * k, q[1] * k, q[2] * k], getEarthPose());
  }

  // ── Every physics tick ────────────────────────────────────────────

  tick(physics: Pick<UqrcPhysics, 'getBodies' | 'getBody'>, dt: number, now = getEarthPoseTime()): void {
    const old = this.at.pose;
    const riders = this.riders(physics);
    this.self = riders.find((p) => p.id === this.selfId()) ?? null;
    this.crew.update(this.self, riders.filter((p) => p !== this.self).map((p) => peerOf(p.id)), this.peerId(), now, dt);
    if (this.voyage() === null) this.crew.clearCourse();
    if (this.self && this.crew.over() && this.at.rampLength > 0) this.turnAway(physics, riders);
    if (this.seated && !this.self) this.leaveControls(now);

    if (this.wire && this.mine) {
      if (this.wire.b !== this.peerId()) this.own(now, this.wire.s); // our id changed as the mesh connected
      this.fly(dt);
      const still = !this.motion.v && !this.motion.c && !this.motion.w;
      if (this.mine) this.wire = this.write(now, this.wire.e, this.wire.s, this.at.rampLength);
      if (!this.seated && still) this.mine = false;
    } else if (this.wire?.o) {
      if (this.at !== this.berth) this.place(this.berth);
      if (now - this.wire.t > HOME_NEWS_S) this.wire = null;
    } else if (this.wire) this.follow(this.wire, dt, now);

    this.before = old;
    const next = this.at.pose;
    if (next !== old || this.seated || this.crew.myBunk()) this.carry(physics, riders, old, next);
    this.mind(dt, now, riders.length > 0);
    this.reboard(physics, dt);
    this.keepPlace(dt);
    this.remember();
  }

  private riders(physics: Pick<UqrcPhysics, 'getBodies'>): Passenger[] {
    const out: Passenger[] = [];
    const earth = getEarthPose();
    const { pose, rampLength } = this.at;
    for (const b of physics.getBodies()) {
      if ((b.kind !== 'self' && b.kind !== 'avatar') || b.meta?.attachedTo !== 'earth-surface') continue;
      const p = quatRotate(earth.invSpinQuat, [b.pos[0] - earth.center[0], b.pos[1] - earth.center[1], b.pos[2] - earth.center[2]]);
      const r = Math.hypot(p[0], p[1], p[2]) || 1;
      const k = (r - BODY_SHELL_RADIUS - FOOT_CUSHION + EARTH_RADIUS) / r;
      const f = earthToShip(pose, [p[0] * k, p[1] * k, p[2] * k]);
      const floor = f.z > STERN_Z ? -(f.z - STERN_Z) * 0.3 : 0;
      if (f.y < floor - 0.6 || f.y > floor + CEILING || f.z < BOW_Z - 0.5 || f.z > STERN_Z + rampLength) continue;
      if (Math.abs(f.x) > (f.z > STERN_Z ? 1.7 : hullHalfWidthAt(f.z) + 0.3)) continue;
      out.push({ id: b.id, ...f });
    }
    return out;
  }

  private set(physics: Pick<UqrcPhysics, 'getBody'>, at: AboardWire): boolean {
    const body = physics.getBody(this.selfId());
    if (!body) return false;
    const w = this.standOn(at);
    const earth = getEarthPose();
    const l = quatRotate(earth.invSpinQuat, [w[0] - earth.center[0], w[1] - earth.center[1], w[2] - earth.center[2]]);
    body.pos = [...w];
    body.prevPos = [...w];
    body.vel = [0, 0, 0];
    body.local = [l[0], l[1], l[2]];
    body.prevLocal = [l[0], l[1], l[2]];
    return true;
  }

  /** All seven places are taken: set the player down at the foot of the ramp. */
  private turnAway(physics: Pick<UqrcPhysics, 'getBody'>, riders: Passenger[]): void {
    const { rampLength } = this.at;
    if (!this.set(physics, { x: 0, y: -rampLength * 0.3, z: STERN_Z + rampLength + 1.5 })) return;
    riders.splice(riders.indexOf(this.self!), 1);
    this.self = null;
    this.crew.leaveShip();
    this.refused++;
  }

  /** The pilot's side: answer the controls, keep off the ground, take off and land. */
  private fly(dt: number): void {
    const m = this.motion;
    const { ahead, turn, lift } = this.input;
    if (this.at.rampLength > 0) {
      if (!(this.seated && lift > 0.3)) { m.v = m.c = m.w = 0; return; }
      // Up: the ramp comes in and she is off.
      this.place({ pose: poseOf(m), rampLength: 0 });
      this.lookIn = this.obstaclesIn = 0;
    }
    this.obstaclesIn -= dt;
    if (this.obstaclesIn <= 0) {
      this.obstaclesIn = OBSTACLES_EVERY_S;
      this.obstacles = readObstacles();
    }
    this.lookIn -= dt;
    if (this.lookIn <= 0) {
      this.lookIn = LOOK_EVERY_S;
      this.look(lift < -0.3);
    }
    const down = lift < -0.3;
    const site = down ? this.spot : null;
    const settle = !!site && !site.why;
    const power = this.crew.manned('engineer') ? ENGINEER_BOOST : 1;
    const hands = this.crew.manned('copilot') ? COPILOT_BOOST : 1;
    // Near the ground and coming down, she straightens up and stops for the landing.
    const wantV = settle ? 0 : clamp(ahead > 0 ? ahead * SPEED_MAX : ahead * ASTERN_MAX, -ASTERN_MAX, this.slow);
    m.v = approach(m.v, wantV, THRUST * power * dt);
    m.w = approach(m.w, settle ? 0 : turn * TURN_MAX * hands, TWIST * hands * dt);
    const floor = settle ? site!.stand.pose.deckRadius : this.floor;
    const ceiling = Math.max(EARTH_RADIUS + HEIGHT_MAX, floor + CRUISE_M);
    let want = lift * LIFT_MAX * (lift > 0 ? power : 1);
    // Ease onto the floor and up to the ceiling; below the floor, climb.
    const gap = m.r - floor;
    want = Math.max(want, gap < 0 ? Math.min(LIFT_HARD, 1 - gap * 1.5) : -Math.max(gap * 1.2, settle ? 0.25 : 0));
    want = Math.min(want, Math.max((ceiling - m.r) * 1.2, gap < 0 ? LIFT_HARD : -LIFT_MAX));
    m.c = approach(m.c, want, (gap < 0 ? 4 : 1) * LIFT * power * dt);
    if (Math.abs(m.c) < 0.002 && want === 0) m.c = 0;
    advance(m, dt);
    if (settle && m.r <= floor + 0.03 && !m.v && !m.w) {
      const { stand, why } = landingAt(m.n, m.h, this.obstacles);
      if (!why) {
        m.r = stand.pose.deckRadius;
        m.c = 0;
        this.noted = null;
        this.place({ pose: stand.pose, rampLength: stand.rampLength });
        return;
      }
    }
    this.noted = down && site?.why && gap < 3 ? site.why : lift > 0.3 && ceiling - m.r < 3 ? 'high' : null;
    this.place({ pose: poseOf(m), rampLength: 0 });
  }

  /** What is under her and ahead: how low she may be, how fast she may go, and whether she could land. */
  private look(down: boolean): void {
    const m = this.motion;
    const fast = clamp((Math.abs(m.v) - 2) / 8, 0, 1);
    const room = BELLY_T + HOVER_M + (CRUISE_M - HOVER_M) * fast;
    const pose = poseOf(m);
    const tops = this.nearby(m);
    const heightAt = (x: number, z: number) => surfaceAt(norm(shipToEarth(pose, x, 0, z)));
    let under = -Infinity;
    for (let z = BOW_Z - 6; z <= STERN_Z + 2; z += 4) for (const x of [-6, 0, 6]) under = Math.max(under, heightAt(x, z));
    for (const o of tops) if (Math.abs(o.x) < 10 && o.z > BOW_Z - 9 && o.z < STERN_Z + 3) under = Math.max(under, o.top);
    this.floor = EARTH_RADIUS + under + room;
    // Rising ground ahead: climb in good time, and slow down if there is not enough.
    this.slow = SPEED_MAX;
    if (m.v > 1) {
      const reach = Math.max(30, m.v * LOOK_AHEAD_S);
      for (let d = 10; d <= reach; d += 10) {
        const z = BOW_Z - 6 - d;
        let top = Math.max(heightAt(-6, z), heightAt(0, z), heightAt(6, z));
        for (const o of tops) if (Math.abs(o.x) < 10 && Math.abs(o.z - z) < 7) top = Math.max(top, o.top);
        const rise = EARTH_RADIUS + top + room - m.r;
        if (rise <= 0) continue;
        const inTime = (d * LIFT_MAX * 0.8) / rise;
        this.slow = Math.max(3, Math.min(this.slow, inTime));
        // By now she must have climbed enough to clear it at her best climb.
        this.floor = Math.max(this.floor, EARTH_RADIUS + top + room - (Math.max(0, d - 10) / Math.max(1, m.v)) * LIFT_MAX * 0.8);
      }
    }
    this.spot = down && Math.abs(m.v) < 6 && m.r - EARTH_RADIUS - under < LANDING_FROM_M ? landingAt(m.n, m.h, this.obstacles) : null;
  }

  private nearby(m: Motion): { x: number; z: number; top: number }[] {
    const near = Math.cos(260 / EARTH_RADIUS);
    const pose = { ...poseOf(m), deckRadius: EARTH_RADIUS };
    const out: { x: number; z: number; top: number }[] = [];
    for (const o of this.obstacles) {
      if (dot(o.n, m.n) < near) continue;
      const p = earthToShip(pose, o.n.map((x) => x * EARTH_RADIUS) as Vec3);
      out.push({ x: p.x, z: p.z, top: o.top });
    }
    return out;
  }

  /** Someone else flies her, or she hovers: follow the last word on where she is. */
  private follow(w: RavenWire, dt: number, now: number): void {
    if (w.l > 0 && this.at.rampLength === w.l && this.at.pose.up === w.n) return;
    const m = reckon(w, now);
    const silent = now - w.t > PILOT_SILENT_S;
    if (this.ease) {
      const k = Math.exp(-dt / EASE_S);
      const { dn, dh, dr } = this.ease;
      this.ease = Math.hypot(...dn) * EARTH_RADIUS < 1e-3 && Math.abs(dh) < 1e-5 && Math.abs(dr) < 1e-3 ? null
        : { dn: [dn[0] * k, dn[1] * k, dn[2] * k], dh: dh * k, dr: dr * k };
    }
    if (this.ease) {
      const { dn, dh, dr } = this.ease;
      m.n = norm([m.n[0] + dn[0], m.n[1] + dn[1], m.n[2] + dn[2]]);
      m.h = turned(norm(tangentAt(m.h, m.n)), m.n, dh);
      m.r += dr;
    }
    this.motion = { ...m, v: silent ? 0 : w.v, c: silent ? 0 : w.c, w: silent ? 0 : w.w };
    this.place({ pose: poseOf(m), rampLength: w.l });
  }

  /** Everyone aboard goes with her as one rigid piece; the pilot is held at the controls. */
  private carry(physics: Pick<UqrcPhysics, 'getBody'>, riders: Passenger[], old: ShipPose, next: ShipPose): void {
    const earth = getEarthPose();
    const shut = this.at.rampLength === 0;
    for (const p of riders) {
      const body = physics.getBody(p.id);
      if (!body) continue;
      const bunk = p.id === this.selfId() ? this.crew.myBunk() : null;
      const pinned = !!bunk || (this.seated && p.id === this.selfId());
      if (pinned) Object.assign(p, { ...(bunk ? spotOf(bunk).lie : HELM), y: 0 });
      // The ramp is coming in: whoever stood on it is indoors now.
      else if (shut && p.z > STERN_Z - 0.4) Object.assign(p, { y: Math.max(0, p.y), z: STERN_Z - 0.4 });
      else if (old === next) continue;
      const w = this.standOn(p);
      body.pos[0] = w[0]; body.pos[1] = w[1]; body.pos[2] = w[2];
      if (pinned) body.vel[0] = body.vel[1] = body.vel[2] = 0;
      if (body.local) {
        const l = quatRotate(earth.invSpinQuat, [w[0] - earth.center[0], w[1] - earth.center[1], w[2] - earth.center[2]]);
        body.local[0] = l[0]; body.local[1] = l[1]; body.local[2] = l[2];
      }
    }
  }

  /** Nobody aboard for long enough: she goes home by herself. */
  private mind(dt: number, now: number, attended: boolean): void {
    if (this.voyage() === null || attended || this.flownByOther(now) || this.boarding) { this.alone = 0; return; }
    this.alone += dt;
    const beside = dot(this.at.pose.up, this.berth.pose.up) > Math.cos(BESIDE_BERTH_M / EARTH_RADIUS);
    const limit = this.at.rampLength === 0 ? HOME_FROM_AIR_S : beside ? HOME_FROM_BERTH_S : HOME_FROM_LAND_S;
    if (this.alone > limit) this.goHome(now);
  }

  // ── A reload on the way ───────────────────────────────────────────

  private remember(): void {
    const at = Date.now();
    if (at - this.savedAt < 2000) return;
    this.savedAt = at;
    try {
      if (this.self && this.berthed) localStorage.setItem(PLACE_KEY, JSON.stringify({ at, ...this.berthed }));
      if (this.voyage() === null) localStorage.removeItem(STORE_KEY);
      else localStorage.setItem(STORE_KEY, JSON.stringify({ at, wire: this.wire, spot: this.self ?? this.boarding }));
    } catch { /* storage full or blocked */ }
  }

  /** Remember your place in this voyage; walking off while she stands gives it up. */
  private keepPlace(dt: number): void {
    const s = this.voyage();
    if (this.self && s !== null) {
      this.leftFor = 0;
      this.berthed = { s, j: this.crew.joinedAt() ?? 0, spot: { x: this.self.x, y: Math.max(0, this.self.y), z: Math.min(STERN_Z - 0.5, this.self.z) } };
    } else if (this.leftFor !== null) {
      // In the air nobody walks off: whatever took you, you may come back.
      if (this.at.rampLength === 0) this.leftFor = null;
      else if ((this.leftFor += dt) > ASHORE_S) {
        this.leftFor = null;
        this.forgetPlace();
      }
    }
  }

  /** You were aboard for this voyage, dropped out, and there is room to come back. */
  canReturn(): boolean {
    const s = this.voyage();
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
    try { localStorage.removeItem(PLACE_KEY); } catch { /* blocked */ }
  }

  /** Pick up where this device left her, if that was a moment ago. */
  recall(now = getEarthPoseTime()): void {
    this.pot.recall(now);
    try {
      const p = JSON.parse(localStorage.getItem(PLACE_KEY) ?? 'null') as { at?: number; s?: unknown; j?: unknown; spot?: unknown } | null;
      const spot = decodeAboard(p?.spot);
      if (p && spot && isNum(p.at) && isNum(p.s) && isNum(p.j) && Date.now() - p.at < PLACE_MS) this.berthed = { s: p.s, j: p.j, spot };
    } catch { /* nothing usable */ }
    try {
      const saved = JSON.parse(localStorage.getItem(STORE_KEY) ?? 'null') as { at?: number; wire?: unknown; spot?: unknown } | null;
      if (!saved || !isNum(saved.at) || Date.now() - saved.at > REMEMBER_MS) return;
      const w = decodeRaven(saved.wire, now);
      if (!w || w.o || (this.wire && !newer(w, this.wire))) return;
      this.wire = { ...w, m: 0 };
      this.ease = null;
      this.boarding = decodeAboard(saved.spot);
      this.boardingFor = 20;
      if (this.boarding && this.berthed?.s === w.s) this.crew.keepPlace(this.berthed.j);
    } catch { /* nothing usable */ }
  }

  /** You were aboard when the page closed: be there again, not in the village. */
  private reboard(physics: Pick<UqrcPhysics, 'getBody'>, dt: number): void {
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

  /**
   * Why the door is shut, or null when it is open. It keeps to the ramp's
   * rules: only while she stands, and only while there is a place aboard.
   */
  doorShut(): string | null {
    if (!this.landed()) return this.self ? 'The tavern door opens when she has landed' : 'The Raven is in the air. The door opens when she has landed';
    return !this.self && this.crew.othersAboard() >= CREW_MAX ? 'The Raven is full: all seven places are taken' : null;
  }

  /** The player steps aboard at `spot`, facing the bow. */
  stepAboard(physics: Pick<UqrcPhysics, 'getBody'>, spot: AboardWire): boolean {
    if (this.doorShut() || !this.set(physics, spot)) return false;
    this.self = { id: this.selfId(), ...spot };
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
    const a = this.before;
    const b = this.at.pose;
    const up = norm(lerp(a.up, b.up, k));
    const heading = norm(tangentAt(lerp(a.heading, b.heading, k), up));
    this.drawn = { origin: lerp(shipToEarth(a, 0, 0, 0), shipToEarth(b, 0, 0, 0), k), up, heading, starboard: starboardOf(up, heading) };
    return this.drawn;
  }

  drawing(): DrawnPose { return this.drawn ?? this.sample(1); }

  /**
   * The camera turns with the ship you stand in. `ahead` and `right` are the
   * camera's level axes (world). Returns how far to turn it this frame (rad),
   * and the view that faces the bow while you settle at the controls.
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
    return { turn, face: this.faceBow ? -angle : null };
  }

  faced(): void {
    this.faceBow = false;
    this.faceAshore = null;
  }
}

const spotOf = (id: BunkId) => BUNK_SPOTS.find((b) => b.id === id)!;

/** Height (m above sea level) of ground, water or a deck at a point: what she must stay above. */
function surfaceAt(n: Vec3): number {
  return Math.max(groundElevationAt(n), waterLevelAt(n), deckElevationAt(n, undefined, 'the-raven'));
}

// ── The one Raven of this world ─────────────────────────────────────

let raven: RavenFlight | null = null;
const watchers = new Set<() => void>();

/** Null until the ship is in the world (switched off, or no berth). */
export const getRaven = (): RavenFlight | null => raven;

/** Put her in the world. Returns the way to take her out again. */
export function launchRaven(selfId: () => string, peerId: () => string): (() => void) | null {
  const berth = getRavenBerth();
  if (!berth) return null;
  const made = new RavenFlight(berth, selfId, peerId);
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
