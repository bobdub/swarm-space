/**
 * pictureSummary — what a finished Lab picture is like, in a few numbers.
 *
 * An 8×8 grid over the picture (how much ink, which colour, which way the
 * lines run, how often they cross), the shape of its lines, and what it is
 * painted with. Worked out from the saved `LabPicture` whenever it is needed,
 * so nothing is added to a creation's record and old pictures work too.
 *
 * Pure arithmetic: no canvas.
 */
import { MAX_POINTS, type LabPicture } from '@/lib/world/labPicture';
import { hexToRgb } from './fieldElementColor';
import { LAB_MATERIALS, type LabMaterialId } from './labMaterials';
import { RECIPE_PARTS, mixPaint, recipeKey, toRecipe, type PaintShares } from './pigmentMixer';

export const GRID = 8;
export const CELLS = GRID * GRID;
export const TURN_BINS = 8;
/** Dots looked at along one side of a cell. */
const DOTS = 12;
const SIDE = GRID * DOTS;

export interface PictureCell {
  /** Share of the cell that is painted, 0..1. */
  ink: number;
  /** The cell's paints mixed together, or null on bare paper. */
  color: string | null;
  /** Which way the lines run, 0..π (a line has no front). */
  dir: number;
  /** How much they agree on it, 0..1. */
  flow: number;
  /** Lines that cross here. */
  crossings: number;
}

export interface PictureSummary {
  cells: PictureCell[];
  /** Painted share of the whole picture. */
  ink: number;
  /** Lines as drawn: the pieces of a mixed line count as one. */
  lines: number;
  /** Average length of a line and of its width, in picture edges. */
  length: number;
  width: number;
  /** How sharply lines turn, as shares: bin 0 is straight on, the last is straight back. */
  turns: number[];
  /** Average way from a line's middle to the nearest other, in picture edges. */
  spacing: number;
  /** 0 when ink is spread evenly over the grid, towards 1 when it is all in one place. */
  clustering: number;
  /** How alike the halves are, 0..1. */
  symmetryLR: number;
  symmetryTB: number;
  crossings: number;
  /** Painted share of each colour, the most first. `paper` is what was left bare. */
  palette: { color: string; share: number; recipe: PaintShares }[];
  paper: number;
  /** Materials by share of the paint. */
  materials: Record<LabMaterialId, number>;
  /** How many different colours there are to see: 1 for one colour. */
  colors: number;
}

// ── Colours back to recipes ──────────────────────────────────────────────

/** Every recipe of one or two materials, with its colour in a calm field. */
const KNOWN: { recipe: PaintShares; lab: number[] }[] = [];
function known(): typeof KNOWN {
  if (KNOWN.length) return KNOWN;
  const seen = new Set<string>();
  for (const a of LAB_MATERIALS) for (const b of LAB_MATERIALS) for (let n = 0; n < RECIPE_PARTS; n++) {
    const recipe = toRecipe(a.id === b.id ? { [a.id]: 1 } : { [a.id]: RECIPE_PARTS - n, [b.id]: n });
    const key = recipeKey(recipe);
    if (seen.has(key)) continue;
    seen.add(key);
    KNOWN.push({ recipe, lab: toLab(mixPaint(recipe).color) });
  }
  return KNOWN;
}

/** OKLab: distances in it are about what the eye sees. */
function toLab(hex: string): number[] {
  const [r, g, b] = hexToRgb(hex).map((v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

const recipes = new Map<string, PaintShares>();

/** The recipe a colour most likely came from. Brightness counts less: the field changes it. */
export function recipeOfColor(hex: string): PaintShares {
  const had = recipes.get(hex);
  if (had) return had;
  const lab = toLab(hex);
  let best: PaintShares = {}, bestD = Infinity;
  for (const k of known()) {
    const d = 0.35 * (lab[0] - k.lab[0]) ** 2 + (lab[1] - k.lab[1]) ** 2 + (lab[2] - k.lab[2]) ** 2;
    if (d < bestD) { bestD = d; best = k.recipe; }
  }
  if (recipes.size > 2000) recipes.clear();
  recipes.set(hex, best);
  return best;
}

// ── The picture ──────────────────────────────────────────────────────────

/** A line as it was drawn. `c` is the colour most of it has. */
export interface Line { p: number[]; s: number; c: string }

/** Put the pieces of a mixed line back together. */
export function linesOf(pic: LabPicture): Line[] {
  const out: Line[] = [];
  let most = 0;
  for (const s of pic.strokes) {
    const last = out[out.length - 1];
    const n = last?.p.length ?? 0;
    let length = 0;
    for (let i = 2; i + 1 < s.p.length; i += 2) length += Math.hypot(s.p[i] - s.p[i - 2], s.p[i + 1] - s.p[i - 1]);
    if (last && last.s === s.s && last.p[n - 2] === s.p[0] && last.p[n - 1] === s.p[1]) {
      last.p.push(...s.p.slice(2));
      if (length > most) { last.c = s.c; most = length; }
    } else { out.push({ p: [...s.p], s: s.s, c: s.c }); most = length; }
  }
  return out;
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Do a–b and c–d cross, apart from merely touching? */
function crossing(a: number[], b: number[]): [number, number] | null {
  const rx = a[2] - a[0], ry = a[3] - a[1], sx = b[2] - b[0], sy = b[3] - b[1];
  const den = rx * sy - ry * sx;
  if (Math.abs(den) < 1e-9) return null;
  const t = ((b[0] - a[0]) * sy - (b[1] - a[1]) * sx) / den;
  const u = ((b[0] - a[0]) * ry - (b[1] - a[1]) * rx) / den;
  if (t <= 1e-6 || t >= 1 - 1e-6 || u <= 1e-6 || u >= 1 - 1e-6) return null;
  return [a[0] + t * rx, a[1] + t * ry];
}

export function summarizePicture(pic: LabPicture): PictureSummary {
  // Records come from peers, so a point may lie anywhere: keep it near the paper.
  const safe: LabPicture = {
    ...pic,
    strokes: pic.strokes.map((s) => ({
      ...s,
      s: clamp(s.s, 1, 80),
      p: s.p.map((v, i) => clamp(v, -pic.w, 2 * (i % 2 ? pic.h : pic.w))),
    })),
  };
  const edge = Math.max(pic.w, pic.h);
  const dots = new Int16Array(SIDE * SIDE).fill(-1);
  const colors: string[] = [];
  const ways = Array.from({ length: CELLS }, () => ({ c: 0, s: 0, n: 0 }));
  const cellAt = (x: number, y: number) =>
    clamp(Math.floor((y / pic.h) * GRID), 0, GRID - 1) * GRID + clamp(Math.floor((x / pic.w) * GRID), 0, GRID - 1);
  const inside = (x: number, y: number) => x >= 0 && y >= 0 && x <= pic.w && y <= pic.h;

  // Paint the dots the line covers, later lines over earlier ones.
  const dotW = pic.w / SIDE, dotH = pic.h / SIDE;
  for (const s of safe.strokes) {
    const c = s.c.toLowerCase();
    let color = colors.indexOf(c);
    if (color < 0) color = colors.push(c) - 1;
    const r = s.s / 2;
    for (let i = 0; i + 3 < s.p.length; i += 2) {
      const [x0, y0, x1, y1] = s.p.slice(i, i + 4);
      const dx = x1 - x0, dy = y1 - y0;
      const len = Math.hypot(dx, dy);
      const gx0 = clamp(Math.floor((Math.min(x0, x1) - r) / dotW), 0, SIDE - 1), gx1 = clamp(Math.floor((Math.max(x0, x1) + r) / dotW), 0, SIDE - 1);
      const gy0 = clamp(Math.floor((Math.min(y0, y1) - r) / dotH), 0, SIDE - 1), gy1 = clamp(Math.floor((Math.max(y0, y1) + r) / dotH), 0, SIDE - 1);
      for (let gy = gy0; gy <= gy1; gy++) for (let gx = gx0; gx <= gx1; gx++) {
        const px = (gx + 0.5) * dotW, py = (gy + 0.5) * dotH;
        const t = len > 0 ? clamp(((px - x0) * dx + (py - y0) * dy) / (len * len), 0, 1) : 0;
        if (Math.hypot(px - x0 - t * dx, py - y0 - t * dy) <= r) dots[gy * SIDE + gx] = color;
      }
      if (len <= 0) continue;
      // Doubled angle, so a line and the same line drawn backwards agree.
      const angle = 2 * Math.atan2(dy, dx);
      const steps = clamp(Math.ceil(len / (edge / SIDE)), 1, SIDE * 3);
      for (let k = 0; k < steps; k++) {
        const x = x0 + (dx * (k + 0.5)) / steps, y = y0 + (dy * (k + 0.5)) / steps;
        if (!inside(x, y)) continue;
        const w = ways[cellAt(x, y)];
        const d = len / steps;
        w.c += Math.cos(angle) * d; w.s += Math.sin(angle) * d; w.n += d;
      }
    }
  }

  const lines = linesOf(safe);

  // Crossings, between lines and within one.
  const crossed = new Uint16Array(CELLS);
  let crossings = 0;
  const parts = lines.flatMap((l) => {
    const out: number[][] = [];
    for (let i = 0; i + 3 < l.p.length; i += 2) out.push(l.p.slice(i, i + 4));
    return out;
  }).slice(0, MAX_POINTS);
  for (let i = 0; i < parts.length; i++) for (let j = i + 1; j < parts.length; j++) {
    const at = crossing(parts[i], parts[j]);
    if (!at || !inside(at[0], at[1])) continue;
    crossed[cellAt(at[0], at[1])]++;
    crossings++;
  }

  // Cells
  const paintOf = (shares: Map<number, number>): string | null => {
    const mix: PaintShares = {};
    for (const [c, n] of shares) addRecipe(mix, recipeOfColor(colors[c]), n);
    return Object.keys(mix).length ? mixPaint(mix).color : null;
  };
  const total = new Map<number, number>();
  const cells: PictureCell[] = [];
  for (let cy = 0; cy < GRID; cy++) for (let cx = 0; cx < GRID; cx++) {
    const here = new Map<number, number>();
    for (let y = 0; y < DOTS; y++) for (let x = 0; x < DOTS; x++) {
      const c = dots[(cy * DOTS + y) * SIDE + cx * DOTS + x];
      if (c < 0) continue;
      here.set(c, (here.get(c) ?? 0) + 1);
      total.set(c, (total.get(c) ?? 0) + 1);
    }
    const w = ways[cells.length];
    let dir = Math.atan2(w.s, w.c) / 2;
    if (dir < 0) dir += Math.PI;
    let ink = 0;
    for (const n of here.values()) ink += n;
    cells.push({
      ink: ink / (DOTS * DOTS),
      color: paintOf(here),
      dir,
      flow: w.n > 0 ? Math.hypot(w.c, w.s) / w.n : 0,
      crossings: crossed[cells.length],
    });
  }

  // Palette
  let painted = 0;
  for (const n of total.values()) painted += n;
  const palette = [...total].map(([c, n]) => ({ color: colors[c], share: n / painted, recipe: recipeOfColor(colors[c]) }))
    .sort((a, b) => b.share - a.share);
  const mixed: PaintShares = {};
  for (const p of palette) addRecipe(mixed, p.recipe, p.share);
  const materials = Object.fromEntries(LAB_MATERIALS.map((m) => [m.id, mixed[m.id] ?? 0])) as Record<LabMaterialId, number>;
  // Shades of one recipe are one colour to the eye.
  const byRecipe = new Map<string, number>();
  for (const p of palette) { const k = recipeKey(p.recipe); byRecipe.set(k, (byRecipe.get(k) ?? 0) + p.share); }
  let even = 0;
  for (const s of byRecipe.values()) even += s * s;

  // Lines
  const turns = new Array<number>(TURN_BINS).fill(0);
  let turned = 0, length = 0, width = 0;
  const middles: [number, number][] = [];
  for (const l of lines) {
    let own = 0, mx = 0, my = 0;
    const n = l.p.length / 2;
    for (let i = 0; i < n; i++) {
      mx += l.p[i * 2]; my += l.p[i * 2 + 1];
      if (i === 0) continue;
      const ax = l.p[i * 2] - l.p[i * 2 - 2], ay = l.p[i * 2 + 1] - l.p[i * 2 - 1];
      own += Math.hypot(ax, ay);
      if (i === n - 1) continue;
      const bx = l.p[i * 2 + 2] - l.p[i * 2], by = l.p[i * 2 + 3] - l.p[i * 2 + 1];
      if (Math.hypot(ax, ay) === 0 || Math.hypot(bx, by) === 0) continue;
      const turn = Math.abs(Math.atan2(ax * by - ay * bx, ax * bx + ay * by));
      turns[Math.min(TURN_BINS - 1, Math.floor((turn / Math.PI) * TURN_BINS))]++;
      turned++;
    }
    length += own; width += l.s;
    middles.push([mx / n, my / n]);
  }
  if (turned) for (let i = 0; i < TURN_BINS; i++) turns[i] /= turned;
  let spacing = 0;
  if (middles.length > 1) {
    for (const a of middles) {
      let near = Infinity;
      for (const b of middles) if (b !== a) near = Math.min(near, Math.hypot(a[0] - b[0], a[1] - b[1]));
      spacing += near;
    }
    spacing /= middles.length * edge;
  }

  const inks = cells.map((c) => c.ink);
  const sum = inks.reduce((a, b) => a + b, 0);
  const squares = inks.reduce((a, b) => a + b * b, 0);
  const same = (other: (x: number, y: number) => number) => {
    let apart = 0;
    for (let y = 0; y < GRID; y++) for (let x = 0; x < GRID; x++) apart += Math.abs(inks[y * GRID + x] - inks[other(x, y)]);
    return sum > 0 ? clamp(1 - apart / (2 * sum), 0, 1) : 0;
  };

  return {
    cells,
    ink: painted / dots.length,
    lines: lines.length,
    length: lines.length ? length / lines.length / edge : 0,
    width: lines.length ? width / lines.length / edge : 0,
    turns,
    spacing,
    clustering: sum > 0 ? clamp((CELLS * squares / (sum * sum) - 1) / (CELLS - 1), 0, 1) : 0,
    symmetryLR: same((x, y) => y * GRID + GRID - 1 - x),
    symmetryTB: same((x, y) => (GRID - 1 - y) * GRID + x),
    crossings,
    palette,
    paper: 1 - painted / dots.length,
    materials,
    colors: even > 0 ? 1 / even : 0,
  };
}

/** Add `amount` of a recipe to a mix. */
function addRecipe(mix: PaintShares, recipe: PaintShares, amount: number): void {
  let parts = 0;
  for (const n of Object.values(recipe)) parts += n;
  for (const [id, n] of Object.entries(recipe) as [LabMaterialId, number][]) mix[id] = (mix[id] ?? 0) + (amount * n) / parts;
}
