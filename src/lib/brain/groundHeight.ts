import { BODY_CENTER_HEIGHT, FEET_SHELL_RADIUS, FOOT_CUSHION } from './earth';
import { craterGroundAt } from './craterCarve';
import { deckElevationAt } from './sea/deckSupport';
import { WATER_WADE_DEPTH, WATER_WALK_SCALE } from './surfaceProfile';
import { seaLevelAt } from './sea/seaSurface';
import { waterLevelAt } from './waterLevel';
import { roostRockAt } from './dragons';
import { pondGroundAt, pondLevelAt } from './nature/pondCarve';
import { emberWaterGroundAt, emberWaterLevelAt } from './emberIsle/emberWater';

/** Water this deep over the pond's bed gives its full drag (m). */
const POND_WADE_M = 0.6;

/** Solid ground, with everything that is carved into the baked terrain. */
function solidGroundAt(localN: [number, number, number], feet?: number): number {
  return pondGroundAt(localN) ?? emberWaterGroundAt(localN) ?? craterGroundAt(localN, undefined, feet);
}

/** Water drag follows the same baked ground as the walker and renderer. */
export function groundWalkScaleAt(localN: [number, number, number], feet?: number): number {
  // Planks are dry: full walking speed on a jetty or deck.
  if (deckElevationAt(localN, feet) > -Infinity) return 1;
  // Still water inland: the village pond's, or the lake's and rivers' on Ember's Brew.
  const pond = pondLevelAt(localN) ?? emberWaterLevelAt(localN);
  if (pond !== null && pond > seaLevelAt(localN)) {
    const wade = Math.min(1, Math.max(0, (pond - groundElevationAt(localN)) / POND_WADE_M));
    return 1 - (1 - WATER_WALK_SCALE) * wade;
  }
  const t = Math.min(1, Math.max(0, (groundElevationAt(localN) - seaLevelAt(localN) - 0.05) / (WATER_WADE_DEPTH - 0.05)));
  const dry = t * t * (3 - 2 * t);
  return WATER_WALK_SCALE + (1 - WATER_WALK_SCALE) * dry;
}

/**
 * Metres above sea level (EARTH_RADIUS) of the solid ground at an
 * Earth-local unit normal — the exact displaced triangle the Earth mesh
 * draws there. On land: land lift + volcano cone. Out at sea: negative,
 * the sea floor (beach shelf → shelf → slope → deep ocean bed). At the
 * summit the crater is carved into it (`craterCarve.ts`): a bowl you can
 * walk down into, and over the vent no ground until the magma head far
 * down the shaft. Solid everywhere else, so nothing can fall into the
 * planet. The village pond's bed is carved into it too
 * (`nature/pondCarve.ts`), and so are the lake and rivers of Ember's Brew
 * (`emberIsle/emberWater.ts`).
 */
export function groundElevationAt(localN: [number, number, number]): number {
  return solidGroundAt(localN);
}

/**
 * What a hull or a sinking hook meets below the water: the ground, or the
 * dragons' mountain standing on the ocean bed (`dragonRoost.ts`), which is
 * not part of the baked terrain.
 */
export function seaFloorAt(localN: [number, number, number]): number {
  return Math.max(groundElevationAt(localN), roostRockAt(localN));
}

/**
 * How far a swimmer floats with their body centre below the water
 * surface (m). The eye sits EYE_LIFT (0.75 m) above the body centre, so
 * the head stays out of the water: shoulders in, eyes ~0.3 m above it.
 */
export const SWIM_BODY_DEPTH = 0.45;

/**
 * Lowest elevation the FEET can be held at by the water: a swimmer's feet
 * hang this far below sea level. Where the sea floor is shallower than
 * this, the walker wades on the floor instead.
 */
export const SWIM_FEET_DEPTH = SWIM_BODY_DEPTH + BODY_CENTER_HEIGHT + FOOT_CUSHION;

/**
 * Elevation (m above sea level) that supports a walker's feet: the solid
 * ground, the water's buoyancy in deep water (riding the shared tide,
 * `sea/seaSurface.ts`, the same surface the sea is drawn at), or a deck standing over the
 * sea (the jetty, `sea/deckSupport.ts`) — whichever is highest. Land and
 * shallows: you stand on the ground. Deep water: you float and swim at
 * the surface with your head out. On a deck: you walk on its planks.
 *
 * Pass the walker's current `feet` elevation where it is known (the
 * physics does): a deck then only counts when the feet are at its level,
 * so a swimmer under the jetty or beside a hull stays in the water.
 */
export function supportElevationAt(localN: [number, number, number], feet?: number): number {
  return Math.max(solidGroundAt(localN, feet), waterLevelAt(localN) - SWIM_FEET_DEPTH, deckElevationAt(localN, feet));
}

/** Feet this far (m) above the water are out of it. A swimmer's hang `SWIM_FEET_DEPTH` below. */
const OUT_OF_WATER_M = 1;

/**
 * True when the walker at this point is swimming rather than standing. Pass
 * `feet` wherever it is known: someone in space or on another world is over
 * some sea of the Earth's too, and is not in it.
 */
export function isSwimmingAt(localN: [number, number, number], feet?: number): boolean {
  if (feet !== undefined && feet > waterLevelAt(localN) + OUT_OF_WATER_M) return false;
  return groundElevationAt(localN) < waterLevelAt(localN) - SWIM_FEET_DEPTH && deckElevationAt(localN, feet) === -Infinity;
}

/**
 * Radius (from Earth centre) where an avatar's FEET rest at an Earth-local
 * unit normal: the supporting ground (or swim level) plus the foot
 * cushion. Identical math to the physics floor, so every viewer puts feet
 * in the same place.
 */
export function feetRadiusAt(localN: [number, number, number], feet?: number): number {
  return FEET_SHELL_RADIUS + supportElevationAt(localN, feet) + FOOT_CUSHION;
}

/**
 * `feetRadiusAt` for something near a walker whose feet are at `feet` (the
 * camera behind them, a remote avatar): decks count only up to their level,
 * so a floor overhead never lifts anyone standing beneath it.
 */
export function feetRadiusBelowAt(localN: [number, number, number], feet: number): number {
  const support = Math.max(solidGroundAt(localN), waterLevelAt(localN) - SWIM_FEET_DEPTH, deckElevationAt(localN, feet));
  return FEET_SHELL_RADIUS + support + FOOT_CUSHION;
}
