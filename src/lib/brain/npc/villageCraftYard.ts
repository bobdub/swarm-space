/**
 * villageCraftYard — the village's four crafting stations, side by side
 * in a small yard between the village circle and the homes.
 *
 * Daytime crafters gather raw material from the world (rock from the
 * biome's boulders, clay and dirt dug beside home, fiber from the grass)
 * and work the Sawpit. On a building evening a villager goes to the
 * station for that evening's material and turns its raw stock into
 * something it can build with:
 *
 *   Stonecutter  rock          → dressed stone   (footing)
 *   Brickworks   clay + dirt   → mud bricks      (walls)
 *   Thatcher     fiber         → thatch          (roof)
 *   Sawpit       wood          → planks          (frame)
 *
 * Fixed positions on the shared village frame, so every device agrees.
 * Members may craft here too in a later step.
 */

export type StationId = 'stonecutter' | 'brickworks' | 'thatcher' | 'sawpit';

export interface CraftStation {
  id: StationId;
  /** Words on its sign. */
  label: string;
  /** Tangent-plane centre (m from the village anchor). */
  tx: number;
  tz: number;
  /** Yaw (radians about local up) that turns its front (+z) to the village centre. */
  yaw: number;
}

/** Direction of the yard from the village centre (radians, in the tx/tz plane). */
const YARD_ANGLE = (230 * Math.PI) / 180;
/** Distance of the stations from the village centre (m). */
const YARD_RADIUS_M = 8.6;
/** Spacing between neighbouring stations along the arc (m). */
const STATION_SPACING_M = 3.2;

const ORDER: ReadonlyArray<{ id: StationId; label: string }> = [
  { id: 'sawpit', label: 'Sawpit' },
  { id: 'stonecutter', label: 'Stonecutter' },
  { id: 'brickworks', label: 'Brickworks' },
  { id: 'thatcher', label: 'Thatcher' },
];

let _stations: CraftStation[] | null = null;

/** The four stations, in a fixed order. */
export function craftStations(): CraftStation[] {
  if (_stations) return _stations;
  const step = STATION_SPACING_M / YARD_RADIUS_M;
  _stations = ORDER.map((s, i) => {
    const a = YARD_ANGLE + (i - (ORDER.length - 1) / 2) * step;
    const ux = Math.cos(a);
    const uz = Math.sin(a);
    return { ...s, tx: ux * YARD_RADIUS_M, tz: uz * YARD_RADIUS_M, yaw: Math.atan2(-ux, -uz) };
  });
  return _stations;
}

export function craftStation(id: StationId): CraftStation {
  return craftStations().find((s) => s.id === id)!;
}

/** Where `name` stands to work at a station: in front of it, a little to one side. */
export function stationWorkSpot(id: StationId, name: string, side: number): { tx: number; tz: number } {
  const s = craftStation(id);
  const r = Math.hypot(s.tx, s.tz) || 1;
  const ux = s.tx / r;
  const uz = s.tz / r;
  // 1.1 m towards the centre (the front), up to ±0.6 m along the bench.
  const along = (side * 2 - 1) * 0.6;
  return { tx: s.tx - ux * 1.1 - uz * along, tz: s.tz - uz * 1.1 + ux * along };
}
