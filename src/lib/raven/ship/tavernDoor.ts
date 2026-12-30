/**
 * tavernDoor — the door between The Raven's bridge and The Green Cat & Red
 * Dragon, the real pub in the village. It is a teleporter: it works both ways
 * wherever she is, on Earth, in the air, in space or on the Moon, so anyone can leave or join a
 * journey late, at no cost. The one thing it cannot do is make an eighth place.
 */
import { getBrainPhysics } from '@/lib/brain/uqrcPhysics';
import { teleportBody, leaveSeat, isSeated } from '@/lib/pub/seating';
import { getRaven } from './flight';
import { TAVERN_LANDING } from './shipLayout';
import { INTO_THE_PUB, pubLandingPos } from './tavernDoorSite';

export { PUB_DOOR, pubLandingPos, RAVEN_DOOR_TABLE, isRavenDoorTable } from './tavernDoorSite';

/** From the bridge to the pub. Returns why not, or null if you are on your way. */
export function goToTavern(selfId: string): string | null {
  const raven = getRaven();
  if (!raven) return NO_SHIP;
  if (!raven.aboard() || raven.piloting() || !getBrainPhysics().getBody(selfId)) return STUCK;
  afterStep(() => {
    if (getRaven() === raven && raven.aboard() && !raven.piloting()
      && teleportBody(selfId, pubLandingPos())) raven.steppedAshore(INTO_THE_PUB);
  });
  return null;
}

/**
 * Carried off to the pub from wherever you were, as the planets' own dangers do. Your place on this voyage is
 * given up, or she would have you straight back aboard; the door beside you leads to her again.
 */
export function carryToPub(selfId: string): void {
  if (isSeated()) leaveSeat();
  if (teleportBody(selfId, pubLandingPos())) getRaven()?.steppedAshore(INTO_THE_PUB);
}

/** From the pub to the bridge. Returns why not, or null if you are on your way. */
export function boardFromTavern(onRefused?: (why: string) => void): string | null {
  const raven = getRaven();
  if (!raven) return NO_SHIP;
  if (raven.full()) return FULL;
  afterStep(() => {
    if (getRaven() !== raven) { onRefused?.(NO_SHIP); return; }
    if (raven.full()) { onRefused?.(FULL); return; }
    if (isSeated()) leaveSeat();
    if (!raven.stepAboard(getBrainPhysics(), { ...TAVERN_LANDING })) onRefused?.(STUCK);
  });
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

const FULL = 'The Raven is full: all seven places are taken';
const NO_SHIP = 'The Raven is not here';
const STUCK = 'The door is stuck. Try again in a moment';
