/**
 * Hard seasons on a shore or meadow (where the hunters are grazers, and thorns keep them off). Now and then an epoch brings drought, famine,
 * hunters or sickness, and each falls on some bodies more than others, so
 * a species that did well for a long time can be gone in an hour. A pure
 * function of the shore's seed and the epoch: every device has the same
 * ones, and none aims at a species by name.
 */
import { HARD_SEASON_CHANCE, LAND_PACE } from './constants';
import type { NurseryEnv } from './environment';
import { EARTH_LIFE } from './lifeWorld';
import { D_PHENO, D_RISK } from './model';
import { clamp01, hash32, u01 } from './operators';
import { T_SPINES, showinessOf, sightOf } from './traits';

export type SeasonKind = 'drought' | 'famine' | 'hunters' | 'sickness';
const KINDS: readonly SeasonKind[] = ['drought', 'famine', 'hunters', 'sickness'];

export interface HardSeason {
  kind: SeasonKind;
  /** Share a wholly exposed lineage loses. */
  severity: number;
}

export function hardSeasonAt(env: NurseryEnv, epoch: number): HardSeason | null {
  const chance = epoch >= (env.world ?? EARTH_LIFE).settlingEpoch ? HARD_SEASON_CHANCE * LAND_PACE : HARD_SEASON_CHANCE;
  if (!env.land || u01(hash32(env.seed, epoch, 0x5ea5)) >= chance) return null;
  return {
    kind: KINDS[hash32(env.seed, epoch, 0x5ea6) & 3],
    severity: 0.6 + 0.38 * u01(hash32(env.seed, epoch, 0x5ea7)),
  };
}

/** How exposed a lineage is, in [0, 1]. `held` is its whole species' share of the shore. */
export function exposureTo(
  kind: SeasonKind, env: NurseryEnv, genome: Float64Array, traits: Float64Array, d: Float64Array, o: number, held: number,
): number {
  // The pond never dries out.
  if (kind === 'drought') return env.wet ? 0 : clamp01(0.2 + 4 * genome[0] * (1 - 0.8 * genome[1]));
  if (kind === 'famine') return clamp01(0.2 + 1.6 * d[o + D_PHENO + 5]);
  if (kind === 'hunters') return clamp01(0.3 + showinessOf(traits) - (env.rooted ? 0.4 * traits[T_SPINES] : 0.4 * sightOf(traits)) + 0.3 * d[o + D_RISK]);
  // Sickness runs through whatever is most common.
  return clamp01(1.3 * held);
}
