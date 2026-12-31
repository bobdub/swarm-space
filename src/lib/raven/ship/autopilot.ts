/**
 * autopilot — The Raven flying herself to a place the pilot chose. It works
 * the same controls a pilot does: every tick it says how to hold them
 * (`PilotInput`), and `flight.ts` alone moves her. So she climbs over hills,
 * slows near a world and lands only where a pilot could.
 *
 * Out in space she points at the world she is bound for, or the way round one
 * that stands between (`sightOf`). Low over it she looks for ground to stand
 * on, nearest the place first, flies there and comes down. Ground that turns
 * out not to do is passed over for the next.
 */
import { EARTH_RADIUS, type Vec3 } from '@/lib/brain/earth';
import { starboardOf, travel } from '@/lib/brain/sea/dockSite';
import type { ShipPose } from './berth';
import { sightOf } from './crew';
import { WORLDS, isWorld, type WorldId } from './worlds';

export interface PilotInput {
  /** Each −1..1: ahead, to starboard, up. */
  ahead: number;
  turn: number;
  lift: number;
}

/** Where she is bound: a world, and a place on it (unit normal in its frame) or anywhere there. As sent. */
export interface AutoTo { k: WorldId; name: string; n?: Vec3 }

const NAME_MAX = 24;
export function decodeAutoTo(raw: unknown): AutoTo | null {
  if (!raw || typeof raw !== 'object') return null;
  const { k, name, n } = raw as Record<string, unknown>;
  if (!isWorld(k) || typeof name !== 'string' || !name) return null;
  const to: AutoTo = { k, name: name.slice(0, NAME_MAX) };
  if (n === undefined) return to;
  if (!Array.isArray(n) || n.length !== 3 || !n.every((x) => typeof x === 'number' && Number.isFinite(x))) return null;
  const l = Math.hypot(n[0], n[1], n[2]);
  return Math.abs(l - 1) < 1e-3 ? { ...to, n: [n[0] / l, n[1] / l, n[2] / l] } : null;
}
export const sameTo = (a: AutoTo, b: AutoTo): boolean =>
  a.k === b.k && a.name === b.name && (a.n && b.n ? dot(a.n, b.n) > 1 - 1e-9 : !a.n === !b.n);

/** What the autopilot needs to see of her. */
export interface AutoView {
  /** Level flight, in the frame of the world she is over: under her, her heading, her deck's distance from its middle (m) and speed. */
  n: Vec3; h: Vec3; r: number; v: number;
  world: WorldId;
  space: boolean;
  landed: boolean;
  pose: ShipPose;
  /** The lowest she may fly here (m from the middle of the world). */
  floor: number;
  /** She is down as low as she goes, and what is below won't do. */
  refused: boolean;
  /** Could she stand there, facing that way? */
  canLand(n: Vec3, h: Vec3): boolean;
}

/** She flies this much (m) higher than she must. */
const ABOVE_M = 30;
/** Near enough (m) to the spot to come down. */
const THERE_M = 3;
/** Slowing for the spot (m/s²): less than she can. */
const EASE = 4;
const SPEED = 40;
/** Pointing further off than this (rad) she turns before she goes. */
const OFF_LEVEL = 0.35;
const OFF_SPACE = 0.3;
/** Out in space, pointing the wrong way faster than this (m/s), she brakes. */
const WRONG_WAY = 20;
/** Spots looked at: how far apart (m, times the root of their number), how many each time, how often (s), and how many before giving up: out to about 460 m. */
const SPOT_M = 12;
const SPOTS_A_LOOK = 4;
const LOOK_S = 0.1;
const SPOTS = 1500;
const GOLDEN = Math.PI * (3 - Math.sqrt(5));
/** Refused for this long (s), or not down after so long, she tries another spot. */
const REFUSED_S = 1;
const DOWN_S = 60;
/** With no place in mind, she looks for ground this far (m) ahead of where she comes in. */
const AHEAD_M = 120;

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit1 = (v: number) => Math.max(-1, Math.min(1, v));
function level(v: Vec3, n: Vec3): Vec3 {
  const d = dot(v, n);
  const t: Vec3 = [v[0] - n[0] * d, v[1] - n[1] * d, v[2] - n[2] * d];
  const l = Math.hypot(...t) || 1;
  return [t[0] / l, t[1] / l, t[2] / l];
}

export class Autopilot {
  /** The place she looks for ground around, and the ground found. */
  private round: Vec3 | null;
  private spot: Vec3 | null = null;
  private tried = 0;
  private lookIn = 0;
  private down = false;
  private downFor = 0;
  private refusedFor = 0;

  constructor(readonly to: AutoTo) { this.round = to.n ?? null; }

  /** How to hold the controls now, or null when there is no ground to stand on near the place. */
  steer(she: AutoView, dt: number): PilotInput | null {
    if (she.landed) return { ahead: 0, turn: 0, lift: 1 };
    if (she.space) return this.across(she.pose, she.v);
    // Another world's air, or its ground: up and out of it.
    if (she.world !== this.to.k) return { ahead: 0, turn: 0, lift: 1 };
    const { radius } = WORLDS[this.to.k];
    const metres = (m: number) => (m * EARTH_RADIUS) / radius;
    this.round ??= travel(she.n, she.h, metres(AHEAD_M));
    if (!this.spot && !this.search(she, metres, dt)) return null;
    if (this.down) {
      this.downFor += dt;
      this.refusedFor = she.refused ? this.refusedFor + dt : 0;
      if (this.refusedFor < REFUSED_S && this.downFor < DOWN_S) return { ahead: 0, turn: 0, lift: -1 };
      this.spot = null;
      this.down = false;
    }
    const to = this.spot ?? this.round;
    const far = Math.acos(unit1(dot(she.n, to))) * radius;
    // Gently, so that it never counts as coming down to land.
    const lift = Math.max(-0.25, unit1((she.floor + ABOVE_M - she.r) / 15));
    if (far < THERE_M) {
      if (this.spot) { this.down = true; this.downFor = this.refusedFor = 0; }
      return { ahead: 0, turn: 0, lift };
    }
    const turn = Math.atan2(dot(to, starboardOf(she.n, she.h)), dot(to, she.h));
    const fast = Math.max(1.5, Math.min(SPEED, Math.sqrt(2 * EASE * Math.max(0, far - THERE_M))));
    return { ahead: Math.abs(turn) < OFF_LEVEL ? fast / SPEED : 0, turn: unit1(turn * 2.5), lift };
  }

  /** Out in space: point at the world, and go. */
  private across(pose: ShipPose, v: number): PilotInput {
    const { turn, rise } = sightOf(pose, WORLDS[this.to.k]);
    const off = Math.hypot(turn, rise);
    return { ahead: off < OFF_SPACE ? 1 : off > 1 && v > WRONG_WAY ? -1 : 0, turn: unit1(turn * 2.5), lift: unit1(rise * 2.5) };
  }

  /** Look at a few more spots, in a widening spiral. False once all have been seen. */
  private search(she: AutoView, metres: (m: number) => number, dt: number): boolean {
    this.lookIn -= dt;
    if (this.lookIn > 0) return true;
    this.lookIn = LOOK_S;
    const centre = this.round!;
    const east = level(Math.abs(centre[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], centre);
    const north = starboardOf(centre, east);
    for (let i = 0; i < SPOTS_A_LOOK; i++) {
      if (this.tried >= SPOTS) return false;
      const k = this.tried++;
      const a = k * GOLDEN;
      const way = east.map((x, j) => x * Math.cos(a) + north[j] * Math.sin(a)) as Vec3;
      const n = k ? travel(centre, way, metres(SPOT_M * Math.sqrt(k))) : centre;
      // The way she will be pointing when she gets there.
      const near = dot(n, she.n) > Math.cos(metres(15) / EARTH_RADIUS);
      const h = near ? level(she.h, n) : level([-she.n[0], -she.n[1], -she.n[2]], n);
      if (!she.canLand(n, h)) continue;
      this.spot = n;
      return true;
    }
    return true;
  }
}
