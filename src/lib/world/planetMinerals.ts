/**
 * planetMinerals — what comes out of deep ground on the Moon and the planets.
 *
 * The layers are the Earth's own (`digStrata.ts`), at the same depths and with
 * the same tools. Dirt and Clay are the same everywhere. Each planet has a
 * common mineral of its own in the seams under the bedrock (the Earth's coal
 * and mixed minerals), and a rare one in place of the Gold Vein. The Moon was
 * made of the Earth, so it has the Earth's gold and nothing in its seams.
 */
import type { LandWorldId } from '@/lib/world/landGrid';
import { digYieldForShell } from '@/lib/world/digYield';
import { DIG_MAX_DEPTH_M, DIG_STRATA, GOLD_TOP_M, shellAtDepth } from '@/lib/world/digStrata';
import { GATHERED_GOODS, type GatheredGoodId } from '@/lib/world/materials';

export type FarWorld = Exclude<LandWorldId, 'earth'>;
interface Minerals {
  common: GatheredGoodId | null;
  rare: GatheredGoodId;
  /** The colours of the seams and of the vein in the wall of a mine. */
  seam: string;
  vein: string;
}
export const PLANET_MINERALS: Record<FarWorld, Minerals> = {
  moon: { common: null, rare: 'gold', seam: '#6d6a72', vein: '#d4a72c' },
  cindra: { common: 'obsidian', rare: 'firegem', seam: '#1b1622', vein: '#ff6a2a' },
  verdane: { common: 'copper', rare: 'jade', seam: '#b8683a', vein: '#2fa36b' },
  nivara: { common: 'icecrystal', rare: 'silver', seam: '#8fdcf5', vein: '#d5dbe6' },
};

const SEAMS = new Set(['coal', 'mixed_minerals']);
const layer = (id: string) => DIG_STRATA.find((s) => s.id === id)!;

/** What one cut of untouched ground gives in this layer of this world. Null for nothing. */
export function mineralIn(world: FarWorld, shellId: string): GatheredGoodId | null {
  if (SEAMS.has(shellId)) return PLANET_MINERALS[world].common;
  const same = digYieldForShell(shellId);
  return same === 'gold' ? PLANET_MINERALS[world].rare : same;
}

export const goodLabel = (id: GatheredGoodId): string => GATHERED_GOODS.find((g) => g.id === id)?.label ?? id;

/** What this world calls a layer: the Gold Vein's place is its rare mineral's. */
export function layerName(world: FarWorld, shellId: string): string {
  const mineral = shellId === 'gold' || SEAMS.has(shellId) ? mineralIn(world, shellId) : null;
  if (mineral) return `${goodLabel(mineral).toLowerCase()} ${shellId === 'gold' ? 'vein' : 'seam'}`;
  if (SEAMS.has(shellId)) return 'empty seam';
  if (shellId === 'oil') return 'dark rock';
  return (shellAtDepth(layer(shellId).top)?.label ?? shellId).toLowerCase();
}

const colour = (hex: string) => `vec3(${[1, 3, 5].map((i) => (parseInt(hex.slice(i, i + 2), 16) / 255).toFixed(3)).join(', ')})`;
const topOf = (id: string) => layer(id).top.toFixed(1);

/** `strata(base, depth, at)`: the colour of the ground `depth` m under the natural ground. Needs `noise`. */
export function strataGlsl(world: FarWorld): string {
  const { seam, vein } = PLANET_MINERALS[world];
  return /* glsl */ `
  vec3 strata(vec3 base, float depth, vec3 at) {
    if (depth < ${SHAPING_M.toFixed(1)}) return base;
    float d = depth + (noise(at * 0.8) - 0.5) * 1.2;
    vec3 c = mix(base, vec3(0.38, 0.31, 0.25), smoothstep(${topOf('mixed_earth')} - 1.0, ${topOf('mixed_earth')} + 1.0, d));
    c = mix(c, vec3(0.34, 0.35, 0.38), smoothstep(${topOf('bedrock')} - 0.4, ${topOf('bedrock')} + 0.4, d));
    // Lumps and threads of it in the rock.
    float ore = noise(at * 2.6) * 0.55 + noise(at * 8.0) * 0.3 + noise(at * 21.0) * 0.15;
    float seams = step(${topOf('coal')}, d) * step(d, ${topOf('oil')}) + step(${topOf('mixed_minerals')}, d) * step(d, ${topOf('gold')});
    c = mix(c, ${colour(seam)}, seams * (0.35 + 0.65 * smoothstep(0.42, 0.52, ore)));
    return mix(c, ${colour(vein)}, step(${topOf('gold')}, d) * (0.12 + 0.88 * smoothstep(0.5, 0.58, ore)));
  }`;
}

/** Down to here (m) the ground is shaped by the half metre. Below it a swing goes a whole cut. */
export const SHAPING_M = 6;
/** One cut of deep ground (m). */
const CUT_M = 3;
const SAME_M = 0.01;

/**
 * How deep one swing takes a hole that is `from` m deep (less than nothing on
 * raised land). It never crosses from one layer into the next, nor out of earth
 * that was put back into ground nobody has dug: `dug` is the deepest this block
 * has ever been.
 */
export function cutTo(from: number, step: number, dug: number): number {
  const at = from + SAME_M;
  if (at < SHAPING_M) return Math.min(from + step, SHAPING_M);
  const stop = at < dug ? dug : DIG_STRATA.find((s) => at < s.bottom)?.bottom ?? DIG_MAX_DEPTH_M;
  return Math.min(from + CUT_M, stop, DIG_MAX_DEPTH_M);
}
/** How deep it is after Dirt goes back in. */
export const fillTo = (from: number, step: number): number => (from - SAME_M > SHAPING_M ? Math.max(from - CUT_M, SHAPING_M) : from - step);

/** Is ground this deep, never dug before, the vein of this world's rare mineral? */
export const isVein = (depth: number): boolean => depth + SAME_M >= GOLD_TOP_M;
