/**
 * volcanoFall — what lava does to the player: the volcano's on the Earth, and
 * what glows in the cracks of Cindra (`cindraLava.ts`).
 *
 * It (or the core beneath the volcano) takes all Health at once, so touching it
 * is a death like any other: `onLifeDeath` carries the body home as a ghost, to
 * the village from the volcano and into the pub from Cindra. A ghost cannot die
 * again, so it is only carried back.
 */
import { LIFE_MAX, type DeathCause } from './lifeMetrics';
import { damageLife } from './lifeStore';

function burn(cause: DeathCause, carryGhostBack: () => void): void {
  if (!damageLife(LIFE_MAX, cause).died) carryGhostBack();
}

export const fallIntoVolcano = (carryGhostBack: () => void): void => burn('volcano', carryGhostBack);
export const stepInCindraLava = (carryGhostBack: () => void): void => burn('lava', carryGhostBack);
