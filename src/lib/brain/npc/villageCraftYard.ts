/**
 * villageCraftYard — the village's one shared workshop: a roofed bench
 * just east of the village circle, inside the rings of homes, with a bay
 * for each craft.
 *
 * Daytime crafters gather raw material from the world (rock from the
 * biome's boulders, clay and dirt dug beside home, fiber from the grass)
 * and saw planks at the Sawpit bay. On a building evening a villager
 * goes to the bay for that evening's material and turns its raw stock
 * into something it can build with:
 *
 *   Stonecutter  rock          → dressed stone   (footing)
 *   Brickworks   clay + dirt   → mud bricks      (walls)
 *   Thatcher     fiber         → thatch          (roof)
 *   Sawpit       wood          → planks          (frame)
 *
 * One fixed position on the shared village frame, so every device
 * agrees. The workshop belongs to the whole village: the heartbeat puts
 * it back whenever it is missing and a villager is alive
 * (`villageHomeBlocks.syncCraftYard`). Members may craft here too in a
 * later step.
 */

import { VILLAGE_CENTRE, outwardFrom } from './villageSite';

export type StationId = 'stonecutter' | 'brickworks' | 'thatcher' | 'sawpit';

export interface CraftStation {
  id: StationId;
  /** Name of its bay. */
  label: string;
  /** Tangent-plane centre of the bay (m from the village anchor). */
  tx: number;
  tz: number;
  /** Yaw (radians about local up) that turns its front (+z) to the village centre. */
  yaw: number;
}

/** Words on the workshop's sign. */
export const WORKSHOP_LABEL = 'Village Workshop';
/** How far east of the village circle the workshop stands (m). */
const WORKSHOP_OUT_M = 11;
/** Spacing between neighbouring bays along the bench (m). */
export const BAY_SPACING_M = 1.5;
/** Villagers on their way elsewhere keep this far from the workshop's centre (m). */
export const WORKSHOP_CLEAR_M = 3.4;
/** How far in front of the bench (towards the village centre) a villager turns in (m). */
const APPROACH_M = WORKSHOP_CLEAR_M + 0.4;

const ORDER: ReadonlyArray<{ id: StationId; label: string }> = [
  { id: 'sawpit', label: 'Sawpit' },
  { id: 'stonecutter', label: 'Stonecutter' },
  { id: 'brickworks', label: 'Brickworks' },
  { id: 'thatcher', label: 'Thatcher' },
];

export interface WorkshopSite {
  tx: number;
  tz: number;
  /** Yaw that turns the bench's front (+z) to the village centre. */
  yaw: number;
  /** Unit vector from the village centre out through the workshop. */
  ux: number;
  uz: number;
}

/** Where the workshop stands. */
export function workshopSite(): WorkshopSite {
  const at = { tx: VILLAGE_CENTRE.tx + WORKSHOP_OUT_M, tz: VILLAGE_CENTRE.tz };
  const { ux, uz } = outwardFrom(at);
  return { ...at, yaw: Math.atan2(-ux, -uz), ux, uz };
}

/** Where a villager turns in to the bench: in front of it, clear of its roof posts. */
export function workshopApproach(): { tx: number; tz: number } {
  const w = workshopSite();
  return { tx: w.tx - w.ux * APPROACH_M, tz: w.tz - w.uz * APPROACH_M };
}

/** Offset of bay `i` along the bench (m, local +x). */
export function bayOffset(i: number): number {
  return (i - (ORDER.length - 1) / 2) * BAY_SPACING_M;
}

let _stations: CraftStation[] | null = null;

/** The four bays of the workshop, in a fixed order along its bench. */
export function craftStations(): CraftStation[] {
  if (_stations) return _stations;
  const w = workshopSite();
  _stations = ORDER.map((s, i) => {
    const along = bayOffset(i);
    // Local +x runs along (−uz, ux) once the bench faces the centre.
    return { ...s, tx: w.tx - w.uz * along, tz: w.tz + w.ux * along, yaw: w.yaw };
  });
  return _stations;
}

export function craftStation(id: StationId): CraftStation {
  return craftStations().find((s) => s.id === id)!;
}

/** Where `name` stands to work at a bay: in front of it, a little to one side. */
export function stationWorkSpot(id: StationId, name: string, side: number): { tx: number; tz: number } {
  const s = craftStation(id);
  const w = workshopSite();
  // 1.1 m towards the centre (the front), up to ±0.45 m along the bench.
  const along = (side * 2 - 1) * 0.45;
  return { tx: s.tx - w.ux * 1.1 - w.uz * along, tz: s.tz - w.uz * 1.1 + w.ux * along };
}
