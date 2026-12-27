/**
 * villageArrival — when a villager arrived in the village, on the shared
 * clock, worked out from the name alone so every device agrees.
 *
 * Starter villagers (Aria, Bren, …) all arrived when the village was
 * founded (`VILLAGE_FOUNDED_MS`). A child is named `<A><B>-<slot>` by
 * the shared roster (`villageRoster.ts`), where `slot` is the base-36 epoch hour it was
 * born in, so its arrival is the start of that hour: work on its home is
 * already under way when it is born, however late in the hour that is.
 * Used to start each villager's home building.
 */
import { EARTH_EPOCH_MS } from '@/lib/brain/earth';

/**
 * When the starter villagers begin building their homes: a once-off,
 * announced event. 00:44 UTC on 20 Dec 2026 (7:44 pm New York time on
 * Sat 19 Dec) is ten minutes before village sunset, so they work the
 * Stonecutter at sunset (7:54 pm New York), start the footings about 13
 * minutes later, raise the walls and roofs at the next two sunsets, and
 * sleep inside from about 3:20 am New York time.
 */
export const VILLAGE_FOUNDED_MS = Date.UTC(2026, 11, 20, 0, 44, 0);

const HOUR_MS = 60 * 60 * 1000;
/** `<A><B>-<base-36 epoch hour>`, as `villageRoster.ts` names a child. */
const CHILD_NAME = /^[^-]+-([0-9a-z]+)$/;

/** Epoch ms a villager arrived, from its name. */
export function arrivalMs(name: string): number {
  const m = CHILD_NAME.exec(name);
  if (m) {
    const slot = parseInt(m[1], 36);
    if (Number.isFinite(slot)) return Math.max(VILLAGE_FOUNDED_MS, slot * HOUR_MS);
  }
  return VILLAGE_FOUNDED_MS;
}

/** True for a villager born in the village rather than one of its founders. */
export function isVillageBorn(name: string): boolean {
  return CHILD_NAME.test(name);
}

/** Arrival on the Earth pose clock (`getEarthPoseTime()` seconds). */
export function arrivalPoseSeconds(name: string): number {
  return (arrivalMs(name) - EARTH_EPOCH_MS) / 1000;
}
