/**
 * tavernDoor — the door between The Raven's bridge and The Green Cat & Red
 * Dragon, the real pub in the village. It is a teleporter: it works both ways
 * wherever she is, on the ground or under way, so anyone can leave or join a
 * journey late, at no cost. The one thing it cannot do is make an eighth place.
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

/** From the bridge to the pub. Returns why not, or null if you are on your way. */
export function goToTavern(selfId: string): string | null {
  const raven = getRaven();
  if (!raven) return NO_SHIP;
  if (raven.piloting() || !getBrainPhysics().getBody(selfId)) return STUCK;
  afterStep(() => { if (teleportBody(selfId, pubLandingPos())) raven.steppedAshore(INTO_THE_PUB); });
  return null;
}

/** From the pub to the bridge. Returns why not, or null if you are on your way. */
export function boardFromTavern(): string | null {
  const raven = getRaven();
  if (!raven) return NO_SHIP;
  if (raven.full()) return 'The Raven is full: all seven places are taken';
  afterStep(() => raven.stepAboard(getBrainPhysics(), { ...TAVERN_LANDING }));
  return null;
}

/**
 * Run `move` once, straight after the next physics step. A body set down
 * between steps is carried by however far the Earth has moved since the last
 * one, which on a slow device drops you through the deck.
 */
function afterStep(move: () => void): void {
  const off = getBrainPhysics().subscribe(() => { off(); move(); });
}

const NO_SHIP = 'The Raven is not here';
const STUCK = 'The door is stuck. Try again in a moment';
