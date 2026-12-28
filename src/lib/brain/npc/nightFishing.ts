/**
 * nightFishing — the villagers' nights on the beach, fishing for sharks.
 *
 * Sharks come inshore at night (`sea/seaLife.ts`), some of them to the water
 * off the village's own shore. Two founders a night go down there with a
 * shark rod and fish from the beach. On Light and Base they take turns, on a
 * night they are not out at the pub; on Game each decides for itself whether
 * to go (`villageLife.ts`). Villagers born here don't go.
 *
 * Who goes, when and where is a pure function of (name, solar day), like the
 * rest of the routine. What they land is in `sharkCatch.ts`.
 */
import { NIGHT_BEACH_DEG } from '@/lib/brain/sea/seaLife';
import { featureStand, nearestFeatures, villageFeatures, type VillageFeature } from './villageFeatures';
import { hash01 } from './npcIdentity';
import { PARTY, founderOnTurn } from './villagePub';
import type { PathPoint } from './villagePaths';
import { VILLAGE_CENTRE, VILLAGE_RANGE_M } from './villageSite';

/** The first night anybody goes: from the evening after this. Nothing before it ever changes. */
export const SHARK_NIGHTS_FROM_MS = Date.UTC(2026, 11, 28, 4, 0, 0);
/** How many go on one night. */
export const SHARK_FISHERS = 2;
/** Solar hour (villager's clock) they leave the beach on Light and Base, after midnight. */
export const SHARK_NIGHT_ENDS_H = 2;
/** How far out from the water's edge a shark rod throws its bait (m): a long surf cast. */
export const SURF_CAST_M = 40;
/** The places on the shore are this far apart, seen from the village circle (degrees). */
const SEAT_DEG = 5;

/** `name`'s place on the beach on the night of `day` by turns, or null when it stays at home. */
export function sharkTurn(name: string, day: number): number | null {
  // The bartender and the party are the first on the list; the next two go fishing.
  for (let seat = 0; seat < SHARK_FISHERS; seat++) if (founderOnTurn(day, PARTY + 1 + seat) === name) return seat;
  return null;
}

function beach(seat: number): VillageFeature {
  const id = `shore-${NIGHT_BEACH_DEG - seat * SEAT_DEG}`;
  const found = villageFeatures().find((f) => f.id === id);
  if (found) return found;
  const a = (NIGHT_BEACH_DEG * Math.PI) / 180;
  const off = { tx: VILLAGE_CENTRE.tx + Math.cos(a) * VILLAGE_RANGE_M, tz: VILLAGE_CENTRE.tz + Math.sin(a) * VILLAGE_RANGE_M };
  return nearestFeatures('water', off, SHARK_FISHERS)[seat] ?? nearestFeatures('water', off, 1)[0];
}

/** Where the villager in place `seat` stands, at the water's edge. */
export function beachSpot(name: string, seat: number): PathPoint & { siteId: string } {
  const at = beach(seat);
  return { ...featureStand(at, hash01(`${name}:${at.id}:stand`)), siteId: at.id };
}

/** Where its bait lies. */
export function baitSpot(seat: number): { tx: number; tz: number } {
  const { tx, tz, side } = beach(seat);
  return { tx: tx - (side?.x ?? 0) * SURF_CAST_M, tz: tz - (side?.z ?? 0) * SURF_CAST_M };
}
