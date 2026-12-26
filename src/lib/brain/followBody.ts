/**
 * followBody — a body here goes where the same member's body went on their
 * other device (`account/liveMirror.ts`).
 *
 * Run after each physics tick, on a kinematic body: it moves the track that
 * drawing reads (`local`, or `footing` on another world), so the eye glides as
 * it does behind a body that walks here.
 */
import { quatRotate, type EarthPose } from './earth';
import { earthLocalPointToWorld, footingById, fromFrame } from './footing';
import type { Body } from './uqrcPhysics';

type Triple = [number, number, number];
/** Further than this is not walking: go there at once. */
const LEAP_M = 12;
/** How much of the way is covered each tick. */
const SHARE = 0.3;

const towards = (from: Triple, to: Triple): Triple => {
  const share = Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2]) > LEAP_M ? 1 : SHARE;
  return [0, 1, 2].map((i) => from[i] + (to[i] - from[i]) * share) as Triple;
};

export function followBody(body: Body, target: { local: Triple; footing?: { id: string; now: Triple } }, pose: EarthPose): void {
  body.vel = [0, 0, 0];
  const held = target.footing && footingById(target.footing.id);
  if (held) {
    const was = body.footing?.id === held.id ? body.footing.now : target.footing!.now;
    const now = towards(was, target.footing!.now);
    body.footing = { id: held.id, prev: was, now };
    body.pos = earthLocalPointToWorld(fromFrame(held.frame(pose), now), pose);
    return;
  }
  // On something this device doesn't have yet (the ship of another): wait for it.
  if (target.footing) return;
  const was = body.local ?? target.local;
  const local = towards(was, target.local);
  if (body.footing || Math.hypot(target.local[0] - was[0], target.local[1] - was[1], target.local[2] - was[2]) > LEAP_M) body.prevLocal = [...local];
  body.footing = undefined;
  body.local = local;
  const w = quatRotate(pose.spinQuat, local);
  body.pos = [pose.center[0] + w[0], pose.center[1] + w[1], pose.center[2] + w[2]];
}
