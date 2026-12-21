/**
 * NATURE_CATALOG — static species data for Phase 2 of
 * `docs/BRAIN_NATURE_PHASES.md`. Pure content: mass, basin, real
 * compound constituents (so colors derive from the periodic-table
 * palette already shared with `compoundCatalog` / `ElementsVisual`).
 *
 * NO behavior here. Lifecycle / motion belongs to Phase 3's
 * BiologyEngine. This module only describes what each species *is*.
 */
import { blendColor, type CompoundConstituent } from '@/lib/virtualHub/compoundCatalog';

export type NatureKind =
  | 'water'
  | 'grass'
  | 'flower'
  | 'tree'
  | 'fish'
  | 'hive'
  | 'bee'
  | 'queen_bee'
  | 'mountain'
  | 'volcano'
  | 'stone';

export interface NatureSpec {
  kind: NatureKind;
  /** Human label for HUD / debug. */
  label: string;
  /** Real chemical proxy — drives the rendered color via `blendColor`. */
  constituents: CompoundConstituent[];
  /** UQRC body mass passed to the BuilderBlockEngine. */
  mass: number;
  /** Curvature basin radius (Phase 1 engine: `pinPiece(world, basin)`). */
  basin: number;
  /** Hard population cap — Phase 3 BiologyEngine will enforce. */
  cap: number;
  /** Optional TTL in seconds (Phase 3). */
  ttlSec?: number;
  /** Pre-blended hex color so renderers don't recompute every frame. */
  color: string;
  /**
   * What the surface looks like under light (sRGB hex), when that is not
   * the colour of its atoms. The atom blend (`color`) paints H, C and O,
   * which are white, grey and red, so cellulose and water came out pale
   * pink-white. Light sees what a material absorbs: chlorophyll takes the
   * red and blue and returns green; water takes the red over its depth and
   * returns blue. Renderers draw `appearance ?? color`.
   */
  appearance?: string;
}

/**
 * Optical colours, from what each material absorbs (sRGB).
 *   leaf: chlorophyll a + b absorb near 430 and 660 nm; a leaf returns
 *         ~12% of green (~550 nm) and little red or blue.
 *   grass: the same pigment in thinner, younger blades, a little lighter.
 *   bark: lignin and tannins absorb blue and green; dry bark returns a
 *         dark brown.
 *   fish: guanine crystals in the scales mirror silver; melanin and
 *         carotenoids on the back give pond fish an olive-bronze.
 *   pond: fresh water absorbs red (~0.3/m at 650 nm), so a 1 m pond over
 *         a dark bed returns blue-green, as the sea does (EarthBody).
 */
export const LEAF_APPEARANCE = '#3d6b2c';
export const GRASS_APPEARANCE = '#55803a';
export const POND_APPEARANCE = '#2c6584';
export const BARK_APPEARANCE = '#5b4128';
export const FISH_APPEARANCE = '#8a7d4e';

/** The colour a nature piece is drawn in. */
export function natureColor(spec: Pick<NatureSpec, 'color' | 'appearance'> | undefined): string {
  return spec?.appearance ?? spec?.color ?? '#888';
}

function spec(
  kind: NatureKind,
  label: string,
  constituents: CompoundConstituent[],
  mass: number,
  basin: number,
  cap: number,
  ttlSec?: number,
): NatureSpec {
  return { kind, label, constituents, mass, basin, cap, ttlSec, color: blendColor(constituents) };
}

function seen(s: NatureSpec, appearance: string): NatureSpec {
  return { ...s, appearance };
}

/**
 * Real chemistry, simplified:
 *   water  = H2O
 *   grass  = cellulose-ish (C, H, O) with N for chlorophyll tint
 *   flower = leaf blend + a touch of P/K/Ca for pigment
 *   tree   = oak / cellulose-dominant
 *   fish   = water-rich tissue (H, O, C, N)
 *   hive   = beeswax (C, H, O) skewed waxy
 *   bee    = chitin (C, H, N, O) — yellow/black handled at render time
 *   stone  = granite: quartz SiO2 + orthoclase feldspar KAlSi3O8
 */
/**
 * Granite, per gathered unit: SiO2 (quartz) + KAlSi3O8 (orthoclase).
 * Shared with `harvestedInventory` so a broken boulder credits exactly
 * the atoms it is made of.
 */
export const STONE_CONSTITUENTS: CompoundConstituent[] = [
  { symbol: 'Si', count: 4 },
  { symbol: 'Al', count: 1 },
  { symbol: 'K', count: 1 },
  { symbol: 'O', count: 10 },
];

export const NATURE_CATALOG: Record<NatureKind, NatureSpec> = {
  water: seen(spec('water', 'Water', [
    { symbol: 'H', count: 2 }, { symbol: 'O', count: 1 },
  ], 2, 0.15, 9999), POND_APPEARANCE),
  grass: seen(spec('grass', 'Grass', [
    { symbol: 'C', count: 6 }, { symbol: 'H', count: 10 }, { symbol: 'O', count: 5 }, { symbol: 'N', count: 1 },
  ], 1, 0.08, 9999), GRASS_APPEARANCE),
  flower: spec('flower', 'Flower', [
    { symbol: 'C', count: 4 }, { symbol: 'H', count: 6 }, { symbol: 'O', count: 3 },
    { symbol: 'N', count: 1 }, { symbol: 'K', count: 1 },
  ], 1, 0.10, 60),
  tree: seen(spec('tree', 'Tree', [
    { symbol: 'C', count: 6 }, { symbol: 'H', count: 10 }, { symbol: 'O', count: 5 },
  ], 8, 0.25, 30), LEAF_APPEARANCE),
  fish: seen(spec('fish', 'Fish', [
    { symbol: 'H', count: 12 }, { symbol: 'O', count: 6 }, { symbol: 'C', count: 4 }, { symbol: 'N', count: 1 },
  ], 3, 0.12, 20), FISH_APPEARANCE),
  hive: spec('hive', 'Hive', [
    { symbol: 'C', count: 46 }, { symbol: 'H', count: 92 }, { symbol: 'O', count: 2 },
  ], 6, 0.20, 4),
  bee: spec('bee', 'Bee', [
    { symbol: 'C', count: 8 }, { symbol: 'H', count: 13 }, { symbol: 'N', count: 1 }, { symbol: 'O', count: 5 },
  ], 0.5, 0.05, 40),
  queen_bee: spec('queen_bee', 'Queen Bee', [
    { symbol: 'C', count: 8 }, { symbol: 'H', count: 13 }, { symbol: 'N', count: 1 }, { symbol: 'O', count: 5 },
    { symbol: 'Fe', count: 1 },
  ], 1, 0.07, 4),
  // Mountain — silicate / basalt-like crust uplifted at convergent plate
  // boundaries. Mass + basin are large because mountains are *terrain*,
  // not creatures: the deep basin makes them a long-lived UQRC pin.
  mountain: spec('mountain', 'Mountain', [
    { symbol: 'Si', count: 1 }, { symbol: 'O', count: 2 },
    { symbol: 'Al', count: 1 }, { symbol: 'Fe', count: 1 },
  ], 50, 1.2, 9999),
  // Volcano — basaltic vent over a convergent seam. Pressure that the
  // mantle accumulates is *visibly* released here (smoke + glow) instead
  // of leaking into the surface field as ground tremor.
  volcano: spec('volcano', 'Volcano', [
    { symbol: 'Si', count: 1 }, { symbol: 'O', count: 2 },
    { symbol: 'Fe', count: 2 }, { symbol: 'Mg', count: 1 },
  ], 80, 1.6, 9999),
  // Stone — a loose granite boulder lying on the surface. One formula
  // unit is quartz (SiO2) + orthoclase feldspar (KAlSi3O8) = Si4 Al K O10.
  // Unlike a mountain it is *gatherable*: a Stone Pick breaks it apart
  // and this exact composition is what lands in the player's element bag.
  stone: spec('stone', 'Stone', STONE_CONSTITUENTS, 12, 0.18, 40),
};

export function getNatureSpec(kind: NatureKind): NatureSpec {
  return NATURE_CATALOG[kind];
}