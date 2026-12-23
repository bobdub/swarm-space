/**
 * tavernDoor — the door between The Raven's bridge and The Green Cat & Red
 * Dragon, the real pub in the village. It works both ways and wherever she is,
 * so nobody is left on the wrong side: leave her in the air by it and she
 * hovers, then flies herself home, and the door in the pub still finds her.
 */
import { BODY_SHELL_RADIUS, EARTH_RADIUS, FOOT_CUSHION, SHARED_VILLAGE_ISLAND_ANCHOR } from '@/lib/brain/earth';
import { BAR_FORWARD_M, BAR_HALF_W_M, BAR_RIGHT_M } from '@/lib/brain/barSite';
import { blockWorldPos } from '@/lib/brain/builderBlockEngine';
import { getBrainPhysics } from '@/lib/brain/uqrcPhysics';
import { teleportBody } from '@/lib/pub/seating';
import { getRaven } from './flight';
import { TAVERN_LANDING } from './shipLayout';

/** Its place in the pub (metres in the bar's site frame): the bare east wall, under the lounge. */
export const PUB_DOOR = { r: BAR_HALF_W_M - 0.25, f: 0 } as const;
/** Where you stand once you are through, a step in from the wall. */
const PUB_LANDING_R = PUB_DOOR.r - 1.5;
/** North along the wall, a little into the room: the counter ahead, the door beside you, and no wall behind the camera. */
const INTO_THE_PUB = 0.25;

export const RAVEN_DOOR_TABLE = 'pub:raven-door';
export const isRavenDoorTable = (tableId: string): boolean => tableId === RAVEN_DOOR_TABLE;

/** Where feet meet the floor just inside the pub's side of the door, as a body's world position. */
export const pubLandingPos = (): [number, number, number] => blockWorldPos({
  anchorPeerId: SHARED_VILLAGE_ISLAND_ANCHOR,
  rightOffset: BAR_RIGHT_M + PUB_LANDING_R,
  forwardOffset: BAR_FORWARD_M + PUB_DOOR.f,
  upOffset: BODY_SHELL_RADIUS - EARTH_RADIUS + FOOT_CUSHION,
});

/** From the bridge to the pub. */
export function goToTavern(selfId: string): boolean {
  const raven = getRaven();
  if (!raven || raven.piloting() || !teleportBody(selfId, pubLandingPos())) return false;
  raven.steppedAshore(INTO_THE_PUB);
  return true;
}

/** From the pub to the bridge. */
export const boardFromTavern = (): boolean => getRaven()?.stepAboard(getBrainPhysics(), { ...TAVERN_LANDING }) ?? false;
