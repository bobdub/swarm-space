/**
 * artGenerator — Infinity paints a picture.
 *
 * It follows what it has learned (`styleOf`): more lines where people put
 * more ink, running the way theirs run, as long and as curved as theirs, in
 * materials they use together. A field of its own, settled around the topic,
 * leans the lines and lights the colours. The lines are drawn with the same
 * brush as a player's (`wetPaint`), so they mix where they cross, and come
 * out as an ordinary `LabPicture`. Nothing is taken from anybody's bag.
 *
 * It paints patterns, not things: a topic sets the mood and never a subject,
 * unless a person taught it those words (`paintTaught`).
 * The same memory, topic and seed always give the same picture.
 */
import { LAB_MATERIALS, type LabMaterialId } from '@/lib/remix/labMaterials';
import { openStudioField } from '@/lib/remix/labField';
import { GRID, linesOf, recipeOfColor } from '@/lib/remix/pictureSummary';
import { Brush, WetPaper, type PaintStroke } from '@/lib/remix/wetPaint';
import { PICTURE_EDGE, pictureFromStrokes, type LabPicture } from '@/lib/world/labPicture';
import type { ArtStyle } from './artMemory';

/** The paper, in the same pixels a player draws in. */
const W = 840, H = 600, MARGIN = 24;
const STEP = 12;

export interface Painting {
  picture: LabPicture;
  q: number;
  /** What it dipped its brush in, the most used first. */
  materials: LabMaterialId[];
}

/** Words that bring a material to mind. */
const MOODS: [LabMaterialId, RegExp][] = [
  ['water', /\b(water|sea|ocean|river|rain|lake|wave|ice|sky|blue)/i],
  ['wood', /\b(wood|tree|forest|branch|root|earth|autumn|brown)/i],
  ['stone', /\b(stone|rock|mountain|cave|moon|winter|gr[ea]y)/i],
  ['fiber', /\b(fib(er|re)|thread|field|grass|sand|desert|wheat)/i],
  ['honey', /\b(honey|bee|fire|ember|sunset|orange|summer)/i],
  ['gem', /\b(gem|jewel|flower|rose|heart|love|pink|spring)/i],
  ['gold', /\b(gold|sun|star|light|crown|morning|yellow)/i],
];

/** mulberry32 over an FNV-1a hash: small, and the same everywhere. */
export function dice(seed: string): () => number {
  let a = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) { a ^= seed.charCodeAt(i); a = Math.imul(a, 0x01000193); }
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

function pick<T>(items: T[], weight: (t: T) => number, roll: number): T {
  const w = items.map((t) => Math.max(0, weight(t)));
  let left = roll * w.reduce((a, b) => a + b, 0);
  for (let i = 0; i < items.length; i++) { left -= w[i]; if (left < 0) return items[i]; }
  return items[items.length - 1];
}

function choosePalette(style: ArtStyle, topic: string, roll: () => number): LabMaterialId[] {
  const ids = LAB_MATERIALS.map((m) => m.id);
  const mood = (id: LabMaterialId) => (MOODS.find(([m]) => m === id)![1].test(topic) ? 1.5 : 0);
  const first = pick(ids, (id) => style.materials[id] + 0.03 + mood(id), roll());
  const out = [first];
  const count = 3 + (roll() < 0.35 ? 1 : 0);
  while (out.length < count) {
    out.push(pick(ids.filter((id) => !out.includes(id)),
      (id) => 0.02 + style.materials[id] * 0.5 + style.pair(out[0], id) + mood(id), roll()));
  }
  return out;
}

type Spot = { x: number; y: number };

export function paintPicture(style: ArtStyle, topic: string, seed: string): Painting | null {
  const roll = dice(`${topic}|${seed}`);
  const palette = choosePalette(style, topic, roll);
  const field = openStudioField(`${topic} ${seed}`.trim(), Object.fromEntries(palette.map((id, i) => [id, 1 / (i + 1)])));
  const paper = new WetPaper();
  const strokes: PaintStroke[] = [];
  const mirror = roll() < clamp((style.symmetryLR - 0.55) * 1.6, 0, 0.7);
  const pressure = clamp((style.width * W) / 6, 0.45, 1);

  const draw = (id: LabMaterialId, spots: Spot[], heavy = 1) => {
    const inside = spots.filter((s) => s.x > 4 && s.y > 4 && s.x < W - 4 && s.y < H - 4);
    if (inside.length < 2) return;
    for (const flip of mirror ? [false, true] : [false]) {
      const at = (s: Spot) => ({ x: flip ? W - s.x : s.x, y: s.y, pressure: pressure * heavy });
      const brush = new Brush(paper, id, at(inside[0]), field.reading(id));
      for (const s of inside.slice(1)) brush.moveTo(at(s));
      paper.add(brush.stroke);
      strokes.push(brush.stroke);
    }
  };

  /** The learned direction at a place, as a doubled angle, smooth between cells. */
  const learned = (x: number, y: number): [number, number] => {
    const gx = clamp((x / W) * GRID - 0.5, 0, GRID - 1.001), gy = clamp((y / H) * GRID - 0.5, 0, GRID - 1.001);
    const x0 = Math.floor(gx), y0 = Math.floor(gy), fx = gx - x0, fy = gy - y0;
    const mix = (v: number[]) =>
      (v[y0 * GRID + x0] * (1 - fx) + v[y0 * GRID + x0 + 1] * fx) * (1 - fy)
      + (v[(y0 + 1) * GRID + x0] * (1 - fx) + v[(y0 + 1) * GRID + x0 + 1] * fx) * fy;
    return [mix(style.dirX), mix(style.dirY)];
  };

  // Where there is room left: the ink people would put there, less what is there.
  const room = style.ink.map((v) => v + 0.02);
  const cells = room.map((_, i) => i);
  const place = (): Spot => {
    const c = pick(cells, (i) => room[i], roll());
    room[c] *= 0.45;
    return { x: (((c % GRID) + roll()) / GRID) * W, y: ((Math.floor(c / GRID) + roll()) / GRID) * H };
  };

  /** One long line from a place, both ways, along the learned flow. */
  const flow = (from: Spot, length: number, across: boolean): Spot[] => {
    const curl = (roll() - 0.5) * clamp(style.turn, 0.05, 1) * 0.35;
    const half = (sign: number): Spot[] => {
      const out: Spot[] = [];
      let { x, y } = from;
      let heading: number | null = null;
      for (let d = 0; d < length / 2; d += STEP) {
        const [dx, dy] = learned(x, y);
        let want = Math.atan2(dy, dx) / 2 + (across ? Math.PI / 2 : 0) + field.lean(x / W, y / H) * 1.3;
        if (heading === null) heading = want + (sign < 0 ? Math.PI : 0);
        // A line has no front: go on the way it was going.
        while (want - heading > Math.PI / 2) want -= Math.PI;
        while (heading - want > Math.PI / 2) want += Math.PI;
        const sure = 0.12 + 0.3 * Math.min(1, Math.hypot(dx, dy));
        heading += clamp((want - heading) * sure, -0.45, 0.45) + curl * sign;
        x += Math.cos(heading) * STEP; y += Math.sin(heading) * STEP;
        if (x < MARGIN || y < MARGIN || x > W - MARGIN || y > H - MARGIN) break;
        out.push({ x, y });
      }
      return out;
    };
    return [...half(-1).reverse(), from, ...half(1)];
  };

  // Long lines first, then lines across them where people's lines cross, then small shapes.
  const many = Math.round(clamp(style.lines, 12, 44) * (mirror ? 0.55 : 1) * (0.8 + roll() * 0.4));
  const long = clamp(style.length, 0.25, 1.1) * W;
  const crossing = clamp(style.crossings / 3, 0.15, 0.5);
  const stems: Spot[][] = [];
  for (let i = 0; i < many * 0.7; i++) {
    const across = i / (many * 0.7) > 1 - crossing;
    const line = flow(place(), long * (0.55 + roll() * 0.8), across);
    draw(across ? palette[1] : roll() < 0.75 ? palette[0] : palette[2], line, across ? 0.9 : 1);
    if (!across && line.length > 8) stems.push(line);
  }

  // Curved hands get leaves and blooms, straight hands get facets.
  const curved = style.turn > 0.3;
  const small = Math.max(3, Math.round(many * 0.3));
  for (let i = 0; i < small && stems.length; i++) {
    const stem = stems[Math.floor(roll() * stems.length)];
    const k = 2 + Math.floor(roll() * (stem.length - 4));
    const at = stem[k], along = Math.atan2(stem[k + 1].y - at.y, stem[k + 1].x - at.x);
    const size = 26 + roll() * 44;
    draw(palette[2], curved ? leaf(at, along + (roll() < 0.5 ? 0.8 : -0.8), size) : facet(at, along, size * 0.7, 3 + Math.floor(roll() * 3)), 0.85);
  }
  const blooms = 1 + Math.floor(roll() * 3);
  for (let i = 0; i < blooms; i++) {
    const at = place();
    const size = 34 + roll() * 50;
    const safe = { x: clamp(at.x, size + 10, W - size - 10), y: clamp(at.y, size + 10, H - size - 10) };
    draw(palette[palette.length - 1], curved ? bloom(safe, size, 3 + Math.floor(roll() * 4), roll() * Math.PI) : spiral(safe, size, roll() * Math.PI * 2), 1);
  }

  const picture = pictureFromStrokes(strokes);
  return picture ? { picture, q: field.q, materials: palette } : null;
}

/**
 * Paint what a person taught, in Infinity's own hand: one of their drawings
 * line by line, with the same brush, leaning and bending a little differently
 * each time. Lines that met still meet.
 */
export function paintTaught(drawings: LabPicture[], topic: string, seed: string): Painting | null {
  if (!drawings.length) return null;
  const roll = dice(`taught|${topic}|${seed}`);
  const from = drawings[Math.floor(roll() * drawings.length)];
  const used = new Map<LabMaterialId, number>();
  const lines = linesOf(from).map((l) => {
    const id = (Object.entries(recipeOfColor(l.c)) as [LabMaterialId, number][]).sort((a, b) => b[1] - a[1])[0][0];
    used.set(id, (used.get(id) ?? 0) + l.p.length);
    return { ...l, id };
  });
  const materials = [...used].sort((a, b) => b[1] - a[1]).map(([id]) => id);
  const field = openStudioField(`${topic} ${seed}`.trim(), Object.fromEntries(materials.slice(0, 4).map((id, i) => [id, 1 / (i + 1)])));

  const k = W / PICTURE_EDGE;
  const turn = (roll() - 0.5) * 0.16, wide = 0.9 + roll() * 0.2, tall = 0.9 + roll() * 0.2;
  const waves = Array.from({ length: 4 }, () => ({ a: 5 + roll() * 9, f: 0.7 + roll() * 1.1, at: roll() * Math.PI * 2 }));
  const wave = (i: number, v: number) => waves[i].a * Math.sin(v * waves[i].f * Math.PI * 2 + waves[i].at);
  /** Where a place on their paper lies on Infinity's. */
  const bend = (px: number, py: number): Spot => {
    const u = clamp(px / from.w, 0, 1), v = clamp(py / from.h, 0, 1);
    const x = (px - from.w / 2) * k * wide, y = (py - from.h / 2) * k * tall;
    return {
      x: W / 2 + x * Math.cos(turn) - y * Math.sin(turn) + wave(0, v) + wave(1, u),
      y: H / 2 + x * Math.sin(turn) + y * Math.cos(turn) + wave(2, u) + wave(3, v),
    };
  };

  const paper = new WetPaper();
  const strokes = lines.map(({ p, s, id }) => {
    const pressure = clamp((s * k) / 6, 0.25, 2) * (0.85 + roll() * 0.3);
    const brush = new Brush(paper, id, { ...bend(p[0], p[1]), pressure }, field.reading(id));
    for (let i = 2; i + 1 < p.length; i += 2) {
      const dx = p[i] - p[i - 2], dy = p[i + 1] - p[i - 1];
      const n = Math.max(1, Math.ceil(Math.hypot(dx, dy) / 30));
      for (let j = 1; j <= n; j++) brush.moveTo({ ...bend(p[i - 2] + (dx * j) / n, p[i - 1] + (dy * j) / n), pressure });
    }
    paper.add(brush.stroke);
    return brush.stroke;
  });
  const picture = pictureFromStrokes(strokes);
  return picture ? { picture, q: field.q, materials } : null;
}

function leaf(at: Spot, angle: number, size: number): Spot[] {
  const out: Spot[] = [];
  for (let i = 0; i <= 16; i++) {
    const t = i <= 8 ? i / 8 : (16 - i) / 8;
    const side = (i <= 8 ? 1 : -1) * Math.sin(t * Math.PI) * size * 0.28;
    const x = t * size;
    out.push({ x: at.x + Math.cos(angle) * x - Math.sin(angle) * side, y: at.y + Math.sin(angle) * x + Math.cos(angle) * side });
  }
  return out;
}

function facet(at: Spot, angle: number, size: number, sides: number): Spot[] {
  return Array.from({ length: sides + 1 }, (_, i) => {
    const a = angle + (i / sides) * Math.PI * 2;
    return { x: at.x + Math.cos(a) * size, y: at.y + Math.sin(a) * size };
  });
}

function bloom(at: Spot, size: number, petals: number, turn: number): Spot[] {
  return Array.from({ length: petals * 12 + 1 }, (_, i) => {
    const a = (i / (petals * 12)) * Math.PI * 2;
    const r = size * (0.35 + 0.65 * Math.abs(Math.cos((a * petals) / 2)));
    return { x: at.x + Math.cos(a + turn) * r, y: at.y + Math.sin(a + turn) * r };
  });
}

function spiral(at: Spot, size: number, turn: number): Spot[] {
  return Array.from({ length: 40 }, (_, i) => {
    const a = turn + i * 0.42, r = size * (i / 39);
    return { x: at.x + Math.cos(a) * r, y: at.y + Math.sin(a) * r };
  });
}
