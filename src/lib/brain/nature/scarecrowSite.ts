/**
 * scarecrowSite — where the scarecrow stands, on the bank of the village pond
 * (the Well of Souls).
 *
 * Like the rack of rods (`pondRods.ts`) it stands on dry bank just inside the
 * rim, which villagers walk round and nobody can claim, so nothing else needs
 * to know about it. It is a fixed spot: nothing is sent or stored.
 */
import type { Vec3 } from '../earth';
import { getPondCarve, pondNormal } from './pondCarve';

/** Distance from the pond's centre (m): dry, and inside the rim. */
const SCARECROW_M = 6.4;
/** Where round the pond it stands: a quarter turn on from the rods, clear of the trees. */
const SCARECROW_ANGLE = (125 * Math.PI) / 180;

export interface ScarecrowSite {
  /** Earth-local unit normal under the post. */
  normal: Vec3;
  /** Earth-local direction it faces: out over the water. */
  toWater: Vec3;
}

let site: ScarecrowSite | null = null;

export function scarecrowSite(): ScarecrowSite {
  if (site) return site;
  const k = getPondCarve();
  const normal = pondNormal(k, Math.cos(SCARECROW_ANGLE) * SCARECROW_M, Math.sin(SCARECROW_ANGLE) * SCARECROW_M);
  const d = [0, 1, 2].map((i) => k.center[i] - normal[i]);
  const l = Math.hypot(d[0], d[1], d[2]);
  site = { normal, toWater: [d[0] / l, d[1] / l, d[2] / l] };
  return site;
}
