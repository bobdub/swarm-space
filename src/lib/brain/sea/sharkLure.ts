/**
 * sharkLure — the shark that comes for a Lab rod's bait, as it is drawn.
 *
 * Every shark swims its shared loop (`seaLife.ts`). While one is coming for
 * this player's float, or fights on their hook, this device draws it leaving
 * that loop for the float, and going back when it is let off. Like a shark
 * backing off after a bite, that is this player's own view: nothing is sent,
 * and where the shark counts as being never changes.
 */
import type { Vec3 } from '../earth';
import { starboardOf, travel } from './dockSite';
import { getFishing } from './fishing';
import { handFloat } from './handRod';
import { arcMetres, seaPoseAt, type SeaCreature, type SeaPose } from './seaLife';
import { fishingFloat } from './villageBoat';

/** How fast a shark closes on the bait and goes back (share of the way, per s). */
const COME_PER_S = 0.4;
const LEAVE_PER_S = 0.15;
/** Circling the float (m), and how fast it goes round in a fight (rad/s). */
const CIRCLE_M = 2.5;
const CIRCLE_RATE = 1.6;

let lured: { id: string; float: Vec3; k: number; at: number } | null = null;

/** Advance once a frame, before the sharks are drawn. */
export function stepSharkLure(t: number): void {
  const f = getFishing();
  const float = handFloat()?.n ?? fishingFloat();
  const hooked = (f.phase === 'bite' || f.phase === 'fight') && f.on === 'shark';
  const id = !f.rod || !float ? null : hooked ? f.sharkId : f.phase === 'waiting' && f.interest > 0 ? f.near?.id ?? null : null;
  if (id && float && lured?.id !== id) lured = { id, float, k: 0, at: t };
  if (!lured) return;
  const dt = Math.min(0.25, Math.max(0, t - lured.at));
  lured.at = t;
  const goal = id !== lured.id ? 0 : hooked ? 1 : f.interest * 0.9;
  if (id === lured.id && float) lured.float = float;
  lured.k = goal > lured.k ? Math.min(goal, lured.k + dt * COME_PER_S) : Math.max(goal, lured.k - dt * LEAVE_PER_S);
  if (lured.k <= 0 && goal <= 0) lured = null;
}

/** Where shark `c` is drawn at `t`: on its loop, or on its way to the bait. */
export function sharkDrawPose(c: SeaCreature, t: number): SeaPose {
  const own = seaPoseAt(c, t);
  if (lured?.id !== c.id || lured.k <= 0) return own;
  const { float, k } = lured;
  // It rounds the float rather than sitting on it.
  const ahead = own.heading;
  const side = starboardOf(own.n, ahead);
  const a = t * CIRCLE_RATE;
  const out = tangent(float, [0, 1, 2].map((i) => ahead[i] * Math.cos(a) + side[i] * Math.sin(a)) as Vec3);
  const round = tangent(float, [0, 1, 2].map((i) => side[i] * Math.cos(a) - ahead[i] * Math.sin(a)) as Vec3);
  const goal = travel(float, out, CIRCLE_M);
  const metres = arcMetres(own.n, goal);
  if (metres < 0.01) return { ...own, n: goal, heading: round };
  const way = tangent(own.n, [goal[0] - own.n[0], goal[1] - own.n[1], goal[2] - own.n[2]]);
  const n = travel(own.n, way, metres * k * k * (3 - 2 * k));
  const near = Math.max(0, (k - 0.8) / 0.2);
  const lead = Math.min(1, k * 4);
  const heading = tangent(n, [0, 1, 2].map((i) => own.heading[i] * (1 - lead) + (way[i] * (1 - near) + round[i] * near) * lead) as Vec3);
  return { n, heading, speed: own.speed + 2 * lead };
}

/** `v` laid flat on the ground at `n`, as a unit vector. */
function tangent(n: Vec3, v: Vec3): Vec3 {
  const up = v[0] * n[0] + v[1] * n[1] + v[2] * n[2];
  const flat: Vec3 = [v[0] - n[0] * up, v[1] - n[1] * up, v[2] - n[2] * up];
  const l = Math.hypot(flat[0], flat[1], flat[2]);
  if (l < 1e-9) return starboardOf(n, Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]);
  return [flat[0] / l, flat[1] / l, flat[2] / l];
}

export function _resetSharkLureForTest(): void {
  lured = null;
}
