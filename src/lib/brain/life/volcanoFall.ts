/**
 * volcanoFall — what a fall into the volcano does to the player.
 *
 * Magma (or the core beneath it) takes all Health at once, so the fall is a
 * death like any other: `onLifeDeath` carries the body to the village as a
 * ghost. A ghost cannot die again, so it is only carried back.
 */
import { LIFE_MAX } from './lifeMetrics';
import { damageLife } from './lifeStore';

export function fallIntoVolcano(carryGhostBack: () => void): void {
  if (!damageLife(LIFE_MAX, 'volcano').died) carryGhostBack();
}
