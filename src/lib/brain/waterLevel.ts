import type { Vec3 } from './earth';
import { pondLevelAt } from './nature/pondCarve';
import { seaLevelAt } from './sea/seaSurface';

/**
 * Elevation (m above mean sea level) of the surface of the water that lies,
 * or would lie, at an Earth-local unit normal: the pond's inside its rim,
 * the sea's at the shared tide everywhere else.
 */
export function waterLevelAt(localN: Vec3): number {
  return pondLevelAt(localN) ?? seaLevelAt(localN);
}
