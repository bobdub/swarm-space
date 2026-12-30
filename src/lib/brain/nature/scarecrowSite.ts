/**
 * scarecrowSite — where the scarecrow stands: by the well on the island of
 * Ember's Brew, watching over the pumpkin patch, as in the story.
 *
 * It stood on the bank of the village pond until bobdub moved it here
 * (31 December 2026). Its spot is part of the island's plan
 * (`emberIsle/emberIslePlan.ts`), which keeps growth off it. It is a fixed
 * spot: nothing is sent or stored.
 */
import type { Vec3 } from '../earth';
import { EMBER_SCARECROW, planNormal } from '../emberIsle/emberIslePlan';

export interface ScarecrowSite {
  /** Earth-local unit normal under the post. */
  normal: Vec3;
  /** Earth-local direction it faces: out over the pumpkins. */
  facing: Vec3;
}

let site: ScarecrowSite | null = null;

export function scarecrowSite(): ScarecrowSite {
  if (site) return site;
  const normal = planNormal(EMBER_SCARECROW.at);
  const ahead = planNormal(EMBER_SCARECROW.watches);
  const d = [0, 1, 2].map((i) => ahead[i] - normal[i]);
  const l = Math.hypot(d[0], d[1], d[2]);
  site = { normal, facing: [d[0] / l, d[1] / l, d[2] / l] };
  return site;
}
