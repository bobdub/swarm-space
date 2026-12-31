import type { Vec3 } from './earth';
import { emberWaterLevelAt } from './emberIsle/emberWater';
import { pondLevelAt } from './nature/pondCarve';
import { seaLevelAt } from './sea/seaSurface';

/**
 * Elevation (m above mean sea level) of the surface of the water that lies,
 * or would lie, at an Earth-local unit normal: the pond's inside its rim,
 * the lake's and rivers' on Ember's Brew down to where the sea takes over,
 * the sea's at the shared tide everywhere else.
 */
export function waterLevelAt(localN: Vec3): number {
  const pond = pondLevelAt(localN);
  if (pond !== null) return pond;
  return Math.max(emberWaterLevelAt(localN) ?? -Infinity, seaLevelAt(localN));
}
