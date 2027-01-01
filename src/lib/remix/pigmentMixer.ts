/**
 * pigmentMixer — what colour the Lab's materials make together.
 *
 * Paint mixes by taking light away, so blue Water over yellow Gold turns
 * green, where averaging the two hex codes would give grey. Each colour
 * channel uses the Kubelka–Munk rule for opaque paint: absorption over
 * scattering adds up by share, and how strongly a share counts comes from
 * the weight of the material's atoms (`constituents`).
 *
 * The Lab field then lights the result: `fieldColor` says how much an
 * element glows at a given Q-score, and curvature deepens the colour. A calm
 * field changes nothing, so a pure material is exactly its own swatch.
 *
 * Pure arithmetic: no canvas, no field, no storage.
 */
import { fieldColor, hexToRgb, hsvToHex, rgbToHsv } from './fieldElementColor';
import { LAB_MATERIALS, SHELL_OF, getLabMaterial, type LabMaterialId } from './labMaterials';
import { ATOMIC_MASS } from './labMint';

/** How much of each material is in the paint; any positive scale. */
export type PaintShares = Partial<Record<LabMaterialId, number>>;

/** The Lab field where the paint is, both 0 (calm) to 1. */
export interface FieldReading { q: number; curvature: number }
export const CALM: FieldReading = { q: 0, curvature: 0 };

export interface Swatch {
  /** `#rrggbb`. */
  color: string;
  /** Whole parts of each material, as small as they go. */
  recipe: PaintShares;
  /** How much the paint shines, 0..1. */
  sheen: number;
}

/** A recipe is told in at most this many parts. */
export const RECIPE_PARTS = 6;
/** The Q at which `fieldColor` leaves an element's brightness alone. */
const REST_Q = 0.25 / 0.45;
/** Darkest a channel gets: real paint always sends a little light back. */
const MIN_REFLECTANCE = 0.002;

/** How glossy each material is by itself. */
const GLOSS: Record<LabMaterialId, number> = {
  wood: 0.15, stone: 0.1, fiber: 0.1, water: 0.6, honey: 0.7, gem: 1, gold: 1,
};

const clamp01 = (v: number) => (v > 0 ? Math.min(1, v) : 0);
const toLinear = (v: number) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const fromLinear = (c: number) => 255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);

/** Absorption over scattering of a surface that reflects `r`, and back. */
const absorb = (r: number) => { const c = Math.max(MIN_REFLECTANCE, r); return (1 - c) ** 2 / (2 * c); };
const reflect = (k: number) => 1 + k - Math.sqrt(k * k + 2 * k);

interface Pigment { ks: number[]; strength: number }
const pigments = new Map<LabMaterialId, Pigment>(LAB_MATERIALS.map((m) => {
  const atoms = m.constituents.reduce((n, c) => n + c.count, 0);
  const mass = m.constituents.reduce((n, c) => n + c.count * (ATOMIC_MASS[c.symbol] ?? 1), 0);
  return [m.id, { ks: hexToRgb(m.color).map((v) => absorb(toLinear(v))), strength: Math.cbrt(mass / atoms / 12) }];
}));

/** Round shares to whole parts, `RECIPE_PARTS` in all, then shorten (2:4 is 1:2). */
export function toRecipe(shares: PaintShares): PaintShares {
  const held = LAB_MATERIALS.map((m) => ({ id: m.id, v: Math.max(0, shares[m.id] ?? 0) })).filter((h) => h.v > 0);
  const total = held.reduce((n, h) => n + h.v, 0);
  if (!(total > 0) || !Number.isFinite(total)) return {};
  const parts = held.map((h) => {
    const exact = (h.v / total) * RECIPE_PARTS;
    // The nudge keeps 2.9999999 a 3, so rounding never depends on float noise.
    const whole = Math.floor(exact + 1e-9);
    return { id: h.id, whole, rest: exact - whole };
  });
  let left = RECIPE_PARTS - parts.reduce((n, p) => n + p.whole, 0);
  for (const p of [...parts].sort((a, b) => b.rest - a.rest)) { if (left <= 0) break; p.whole++; left--; }
  const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
  const by = parts.reduce((g, p) => gcd(g, p.whole), 0) || 1;
  return Object.fromEntries(parts.filter((p) => p.whole > 0).map((p) => [p.id, p.whole / by]));
}

/** One text for one recipe, in the order the materials are listed. */
export function recipeKey(recipe: PaintShares): string {
  return LAB_MATERIALS.filter((m) => (recipe[m.id] ?? 0) > 0).map((m) => `${m.id}:${recipe[m.id]}`).join('+');
}

/** "2 Water + 1 Gold", most first; a pure material is just its name. */
export function recipeLabel(recipe: PaintShares): string {
  const held = LAB_MATERIALS.filter((m) => (recipe[m.id] ?? 0) > 0)
    .sort((a, b) => (recipe[b.id] ?? 0) - (recipe[a.id] ?? 0));
  if (held.length === 1) return held[0].label;
  return held.map((m) => `${recipe[m.id]} ${m.label}`).join(' + ');
}

/** The chemistry behind a recipe: "2(H2O) + Fe2". */
export function recipeFormula(recipe: PaintShares): string {
  return LAB_MATERIALS.filter((m) => (recipe[m.id] ?? 0) > 0).map((m) => {
    const unit = m.constituents.map((c) => `${c.symbol}${c.count > 1 ? c.count : ''}`).join('');
    const n = recipe[m.id] ?? 0;
    return n > 1 ? `${n}(${unit})` : unit;
  }).join(' + ');
}

/** How much brighter the recipe's elements are at this Q than in a calm field. */
function glow(recipe: PaintShares, q: number): number {
  const peak = (hex: string) => Math.max(...hexToRgb(hex));
  let lit = 0, rest = 0;
  for (const m of LAB_MATERIALS) {
    const share = recipe[m.id] ?? 0;
    if (share <= 0) continue;
    for (const c of m.constituents) {
      const shell = SHELL_OF[c.symbol] ?? 2;
      lit += share * c.count * peak(fieldColor(c.symbol, shell, REST_Q + q * (1 - REST_Q)));
      rest += share * c.count * peak(fieldColor(c.symbol, shell, REST_Q));
    }
  }
  return rest > 0 ? lit / rest : 1;
}

const swatches = new Map<string, Swatch>();

/** The colour, recipe and shine of a paint. Same shares and field, same answer. */
export function mixPaint(shares: PaintShares, field: FieldReading = CALM): Swatch {
  const recipe = toRecipe(shares);
  // Tenths of field are enough to see, and keep the colours of one drawing few.
  const q = Math.round(clamp01(field.q) * 10) / 10;
  const curvature = Math.round(clamp01(field.curvature) * 10) / 10;
  const key = `${recipeKey(recipe)}|${q}|${curvature}`;
  const known = swatches.get(key);
  if (known) return known;

  const held = LAB_MATERIALS.filter((m) => (recipe[m.id] ?? 0) > 0);
  let rgb: number[];
  if (held.length === 0) rgb = [68, 68, 68];
  else if (held.length === 1) rgb = hexToRgb(getLabMaterial(held[0].id).color);
  else {
    const ks = [0, 0, 0];
    let weight = 0;
    for (const m of held) {
      const p = pigments.get(m.id)!;
      const w = (recipe[m.id] ?? 0) * p.strength;
      weight += w;
      for (let i = 0; i < 3; i++) ks[i] += p.ks[i] * w;
    }
    rgb = ks.map((k) => fromLinear(reflect(k / weight)));
  }

  const parts = held.reduce((n, m) => n + (recipe[m.id] ?? 0), 0);
  const gloss = parts ? held.reduce((n, m) => n + GLOSS[m.id] * (recipe[m.id] ?? 0), 0) / parts : 0;
  const sheen = gloss * q;
  const [h, s, v] = rgbToHsv(rgb[0], rgb[1], rgb[2]);
  // The shine takes a little colour out, as a highlight does.
  const color = hsvToHex(h, clamp01(s * (1 + 0.15 * curvature) * (1 - 0.18 * sheen)), clamp01(v * glow(recipe, q)));
  const swatch: Swatch = { color, recipe, sheen };
  if (swatches.size > 4000) swatches.clear();
  swatches.set(key, swatch);
  return swatch;
}
