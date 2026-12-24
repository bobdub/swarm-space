/**
 * digStrata — the layers a hole goes through, in metres below the ground.
 *
 * The layers and what they are made of are the planet's own shells
 * (`earthShells.ts`), in the same order. Their thicknesses there are shares
 * of the whole planet (the gold starts 545 m down), far past what anyone
 * digs by hand, so a hole crosses the same layers at this scale instead.
 * Everything that asks "what is at this depth?" asks here: the tool rules,
 * the goods, and the walls that are drawn.
 */
import { EARTH_SHELLS, type EarthShell } from '@/lib/brain/earthShells';

export interface Stratum {
  id: string;
  /** Depth of its top and bottom below the ground (m). */
  top: number;
  bottom: number;
}

const BOTTOMS: [id: string, bottom: number][] = [
  ['grass', 0.3],
  ['soil', 4],
  ['dirt', 10],
  ['mixed_earth', 20],
  ['bedrock', 36],
  ['coal', 40],
  ['oil', 43],
  ['mixed_minerals', 52],
  ['gold', 66],
  // A thin skin nothing cuts, so no hole goes on through the planet.
  ['diamond_upper', 67],
];

export const DIG_STRATA: Stratum[] = BOTTOMS.map(([id, bottom], i) => ({
  id, bottom, top: i === 0 ? 0 : BOTTOMS[i - 1][1],
}));

const top = (id: string): number => DIG_STRATA.find((s) => s.id === id)!.top;
/** Where the rock starts: from here down is pick work. */
export const ROCK_TOP_M = top('bedrock');
export const GOLD_TOP_M = top('gold');
/** Hard floor: the diamond under the Gold Vein. Holes end on it, never in it. */
export const DIG_MAX_DEPTH_M = top('diamond_upper');

const SHELLS = new Map(EARTH_SHELLS.filter((s) => s.side === 'outer').map((s) => [s.id, s]));

/** The layer at the floor of a hole `depth` metres deep. */
export function shellAtDepth(depth: number): EarthShell | null {
  const s = DIG_STRATA.find((l) => depth < l.bottom) ?? DIG_STRATA[DIG_STRATA.length - 1];
  return SHELLS.get(s.id) ?? null;
}

/** True for the layers a shovel cannot dig. */
export function isRockShell(shellId: string): boolean {
  const s = DIG_STRATA.find((l) => l.id === shellId);
  return !!s && s.top >= ROCK_TOP_M;
}

/**
 * How deep one cut reaches. It stops where the ground starts to need
 * another tool, so a shovel never goes through rock nor a Stone Pick
 * through gold.
 */
export function cutDepth(from: number, step: number): number {
  const stop = [ROCK_TOP_M, GOLD_TOP_M, DIG_MAX_DEPTH_M].find((d) => from < d) ?? DIG_MAX_DEPTH_M;
  return Math.min(from + step, stop);
}

/**
 * Depth for a hole saved when the layers had the planet's own thickness: a
 * shovel used to go through rock, so one dug past it now ends on the rock,
 * and one a pick had taken near the gold ends at the top of that layer.
 */
export function depthFromPlanetScale(depth: number): number {
  if (depth >= 544) return GOLD_TOP_M;
  if (depth >= 408) return top('mixed_minerals');
  return Math.min(depth, ROCK_TOP_M);
}
