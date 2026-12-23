/**
 * seating — put the avatar physically on a stool.
 *
 * Taking a seat is not just a camera tweak: the local body is teleported
 * onto the stool that belongs to your seat index, so every other peer
 * sees you sitting at the table through the normal pose broadcast.
 */

import { getBrainPhysics } from '@/lib/brain/uqrcPhysics';
import { getEarthPose, worldDisplacementToEarthLocal } from '@/lib/brain/earth';
import { pubSeatWorldPos } from '@/lib/world/pubAnchors';
import { isLoungeSeat } from './barStools';
import { sitDown, standUp } from './seatStore';
import { seatLockFor } from './seatLock';

/** Extra eye height while seated (negative = lower than standing). */
export const SEATED_EYE_LIFT = -0.35;

/** Hard-place a body, keeping the interpolation tracks in register. */
export function teleportBody(id: string, world: [number, number, number]): boolean {
  const body = getBrainPhysics().getBody(id);
  if (!body) return false;
  body.pos = [world[0], world[1], world[2]];
  body.prevPos = [world[0], world[1], world[2]];
  body.vel = [0, 0, 0];
  const pose = getEarthPose();
  const local = worldDisplacementToEarthLocal(
    [world[0] - pose.center[0], world[1] - pose.center[1], world[2] - pose.center[2]],
    pose,
  );
  body.local = [local[0], local[1], local[2]];
  body.prevLocal = [local[0], local[1], local[2]];
  return true;
}

/**
 * While seated the body is PINNED to the stool after every physics tick. Without the
 * pin the support basin and residual velocity slide the avatar off the
 * stool within a second or two, dropping the view under the tabletop.
 * Any movement intent releases the pin so the player can just walk away.
 */
let pin: { tableId: string; index: number; selfId: string } | null = null;
let unsubscribePin: (() => void) | null = null;

function enforcePin() {
  if (!pin) return;
  const physics = getBrainPhysics();
  const intent = physics.getIntent(pin.selfId);
  // Ignore controller dead-zone noise. Only a deliberate movement input
  // releases the stool pin; an idle avatar must remain visibly seated.
  if (intent && (Math.abs(intent.fwd) > 0.2 || Math.abs(intent.right) > 0.2)) {
    leaveSeat();
    return;
  }
  // Re-resolve the authoritative index every tick: if a neighbour stands
  // up the shared seat list reorders, and the local pin must follow it so
  // remote seat locks and the local body never disagree.
  const lock = seatLockFor(pin.selfId);
  if (lock && lock.tableId === pin.tableId && lock.index !== pin.index) {
    pin = { ...pin, index: lock.index };
  }
  const target = pubSeatWorldPos(pin.tableId, pin.index);
  if (target) {
    teleportBody(pin.selfId, target);
    physics.setIntent(pin.selfId, { fwd: 0, right: 0, yaw: intent?.yaw ?? 0, basis: intent?.basis });
  }
}

/**
 * Move the local avatar onto the stool for `index` at `tableId` and
 * apply the seated camera pose. Falls back to the camera-only lift when
 * no stool is registered yet.
 */
export function takeSeatAt(tableId: string, index: number, selfId: string): boolean {
  const target = pubSeatWorldPos(tableId, index);
  let placed = false;
  if (target && selfId) placed = teleportBody(selfId, target);
  // The pinned body already sits a stool-height above the floor, so the
  // eye drops a little rather than rising: the old +0.45 m lift put the
  // third-person camera (another +1.2 m) up through the 4 m bar roof.
  // From a sofa you look at the screen, not down at a tabletop.
  sitDown(SEATED_EYE_LIFT, isLoungeSeat(tableId) ? 0 : -0.35);
  if (placed) {
    pin = { tableId, index, selfId };
    // Run in the physics clock, after each integration step. An independent
    // requestAnimationFrame loop raced catch-up ticks and briefly exposed a
    // displaced body to the camera and presence broadcaster.
    if (!unsubscribePin) unsubscribePin = getBrainPhysics().subscribe(enforcePin);
  }
  return placed;
}

export function isSeated(): boolean {
  return pin !== null;
}

export function leaveSeat(): void {
  pin = null;
  if (unsubscribePin) {
    unsubscribePin();
    unsubscribePin = null;
  }
  standUp();
}

