/**
 * seating — put the avatar physically on a stool.
 *
 * Taking a seat is not just a camera tweak: the local body is teleported
 * onto the stool that belongs to your seat index, so every other peer
 * sees you sitting at the table through the normal pose broadcast.
 */

import { getBrainPhysics } from '@/lib/brain/uqrcPhysics';
import { landUnder } from '@/lib/brain/worldGround';
import { placeBody } from '@/lib/brain/placeBody';
import { pubSeatWorldPos } from '@/lib/world/pubAnchors';
import { isLoungeSeat } from './barStools';
import { sitDown, standUp } from './seatStore';
import { seatLockFor } from './seatLock';

/** Extra eye height while seated (negative = lower than standing). */
export const SEATED_EYE_LIFT = -0.35;

/** Hard-place a body, keeping the interpolation tracks in register. */
export function teleportBody(id: string, world: [number, number, number]): boolean {
  // A stool on another world holds you to that world, not to a spot in space.
  const { world: on, n, r } = landUnder(world);
  const at: [number, number, number] = [n[0] * r, n[1] * r, n[2] * r];
  return placeBody(getBrainPhysics(), id, world, on === 'earth' ? undefined : { id: on, prev: at, now: at });
}

/**
 * While seated the body is PINNED to the stool after every physics tick. Without the
 * pin the support basin and residual velocity slide the avatar off the
 * stool within a second or two, dropping the view under the tabletop.
 * Any movement intent releases the pin so the player can just walk away.
 */
let pin: { tableId: string; index: number; selfId: string } | null = null;
/** A seat that is nobody's table: where its sitter's body goes, now. */
let plain: { selfId: string; at: () => [number, number, number] } | null = null;
const PLAIN_SEAT_HOLD_M = 3;
let unsubscribePin: (() => void) | null = null;

function enforcePin() {
  const who = pin?.selfId ?? plain?.selfId;
  if (!who) return;
  const physics = getBrainPhysics();
  const intent = physics.getIntent(who);
  // Ignore controller dead-zone noise. Only a deliberate movement input
  // releases the stool pin; an idle avatar must remain visibly seated.
  if (intent && (Math.abs(intent.fwd) > 0.2 || Math.abs(intent.right) > 0.2)) {
    leaveSeat();
    return;
  }
  if (plain) {
    const at = plain.at(), pos = physics.getBody(who)?.pos;
    // Carried off by something else (a journey, a rescue): the seat lets go.
    if (!pos || Math.hypot(pos[0] - at[0], pos[1] - at[1], pos[2] - at[2]) > PLAIN_SEAT_HOLD_M) {
      leaveSeat();
      return;
    }
    teleportBody(who, at);
    physics.setIntent(who, { fwd: 0, right: 0, yaw: intent?.yaw ?? 0, basis: intent?.basis });
    return;
  }
  if (!pin) return;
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
    plain = null;
    pin = { tableId, index, selfId };
    // Run in the physics clock, after each integration step. An independent
    // requestAnimationFrame loop raced catch-up ticks and briefly exposed a
    // displaced body to the camera and presence broadcaster.
    if (!unsubscribePin) unsubscribePin = getBrainPhysics().subscribe(enforcePin);
  }
  return placed;
}

/** Sit down on a chair, a stool or a bed that stands somewhere by itself. `at` is where the body goes (world). */
export function takePlainSeat(selfId: string, at: () => [number, number, number]): boolean {
  leaveSeat();
  if (!teleportBody(selfId, at())) return false;
  sitDown(SEATED_EYE_LIFT, 0);
  plain = { selfId, at };
  unsubscribePin = getBrainPhysics().subscribe(enforcePin);
  return true;
}

export function isSeated(): boolean {
  return pin !== null || plain !== null;
}

export function leaveSeat(): void {
  pin = null;
  plain = null;
  if (unsubscribePin) {
    unsubscribePin();
    unsubscribePin = null;
  }
  standUp();
}

