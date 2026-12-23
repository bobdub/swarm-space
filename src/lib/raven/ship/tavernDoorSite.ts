/** The shared pub endpoint of The Raven's teleporter, also the safe return
 * point if two simultaneous boarders compete for the last place mid-flight. */
import { BODY_SHELL_RADIUS, EARTH_RADIUS, FOOT_CUSHION, SHARED_VILLAGE_ISLAND_ANCHOR } from '@/lib/brain/earth';
import { BAR_FORWARD_M, BAR_HALF_W_M, BAR_RIGHT_M } from '@/lib/brain/barSite';
import { blockWorldPos } from '@/lib/brain/builderBlockEngine';

/** Its place in the pub (metres in the bar's site frame): the bare east wall, under the lounge. */
export const PUB_DOOR = { r: BAR_HALF_W_M - 0.25, f: 0 } as const;
/** Where you stand once you are through, a step in from the wall. */
const PUB_LANDING_R = PUB_DOOR.r - 1.5;
/** North along the wall, a little into the room: the counter ahead and the door beside you. */
export const INTO_THE_PUB = 0.25;

export const RAVEN_DOOR_TABLE = 'pub:raven-door';
export const isRavenDoorTable = (tableId: string): boolean => tableId === RAVEN_DOOR_TABLE;

/** Where feet meet the floor just inside the pub's side of the door, as a body's world position. */
export const pubLandingPos = (): [number, number, number] => blockWorldPos({
  anchorPeerId: SHARED_VILLAGE_ISLAND_ANCHOR,
  rightOffset: BAR_RIGHT_M + PUB_LANDING_R,
  forwardOffset: BAR_FORWARD_M + PUB_DOOR.f,
  upOffset: BODY_SHELL_RADIUS - EARTH_RADIUS + FOOT_CUSHION,
});
