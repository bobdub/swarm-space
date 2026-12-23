/**
 * pondRods — the rack of fishing rods on the bank of the village pond.
 *
 * Anyone standing by the rack may borrow a rod, free and without making one
 * first. A borrowed rod is an ordinary Fishing Rod in the hand
 * (`sea/handRod.ts`) that belongs to the pond: put it down, or carry it off
 * past `ROD_KEEP_M`, and it is back on the rack, never left in the world.
 * Whatever was in the hand before comes back with it.
 *
 * The rack stands just inside the pond's rim, on dry bank: villagers already
 * walk round the rim and nobody can claim land there, so nothing else needs
 * to know about it. It is a fixed spot, so nothing is sent or stored, and
 * the rack never runs out: only your own device shows your rod gone.
 */
import { EARTH_RADIUS, type Vec3 } from '../earth';
import { FISHING_ROD_ID } from '../prefabHouseCatalog';
import { getHeldTool, setHeldTool } from '@/lib/world/heldToolStore';
import { getPondCarve, pondDistance, pondNormal } from './pondCarve';

/** Rods on the rack. */
export const RACK_RODS = 4;
/** Distance of the rack from the pond's centre (m): dry, and inside the rim. */
const RACK_M = 6.35;
/** Where round the pond it stands: the village side, well to the right of the tree there. */
const RACK_ANGLE = (35 * Math.PI) / 180;
/** Stand this close to the rack (m) to borrow a rod. */
export const RACK_REACH_M = 3;
/** A borrowed rod goes back to the rack beyond this distance from the pond's centre (m). */
export const ROD_KEEP_M = 20;

export interface PondRackSite {
  /** Earth-local unit normal under the middle of the rack. */
  normal: Vec3;
  /** Earth-local direction from the rack to the water. */
  toWater: Vec3;
}

let site: PondRackSite | null = null;

export function pondRackSite(): PondRackSite {
  if (site) return site;
  const k = getPondCarve();
  const normal = pondNormal(k, Math.cos(RACK_ANGLE) * RACK_M, Math.sin(RACK_ANGLE) * RACK_M);
  const d = [0, 1, 2].map((i) => k.center[i] - normal[i]);
  const l = Math.hypot(d[0], d[1], d[2]);
  site = { normal, toWater: [d[0] / l, d[1] / l, d[2] / l] };
  return site;
}

/** Is someone at `n` (Earth-local unit normal) close enough to borrow a rod? */
export function atPondRack(n: Vec3): boolean {
  const r = pondRackSite().normal;
  return EARTH_RADIUS * Math.hypot(n[0] - r[0], n[1] - r[1], n[2] - r[2]) <= RACK_REACH_M;
}

/** Take a rod from the rack, setting aside what was in the hand. */
export function borrowPondRod(actorId: string, now = Date.now()): void {
  const before = getHeldTool();
  if (before?.prefabId === FISHING_ROD_ID) return;
  setHeldTool({
    prefabId: FISHING_ROD_ID,
    borrowed: { before },
    source: {
      placementId: `pond-rod-${now}`,
      anchorId: 'earth',
      prefabId: FISHING_ROD_ID,
      actorId,
      hitPoint: [0, 0, 0],
      placedAtPoseTime: 0,
      localNormal: pondRackSite().normal,
      yaw: 0,
      createdAt: now,
      _origin: 'local',
    },
  });
}

/** Put a borrowed rod back. Returns false when the hand holds no borrowed rod. */
export function returnPondRod(): boolean {
  const held = getHeldTool();
  if (!held?.borrowed) return false;
  setHeldTool(held.borrowed.before);
  return true;
}

/** Send a borrowed rod back once its holder has left the pond. */
export function returnPondRodIfFar(n: Vec3): boolean {
  return pondDistance(n) > ROD_KEEP_M && returnPondRod();
}
