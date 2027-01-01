/**
 * artRemix — Infinity makes something of its own out of what it was taught.
 *
 * Never a copy. From one drawing it changes the proportions, the lean and the
 * paints, fills shapes and adds marks of its own. From two or more it also
 * blends two of them: their large lines are matched and brought to a place and
 * size in between, and the picture takes lines from both.
 *
 * `likeness` says how near its lines are to a drawing it learned from, either
 * way round, both without the marks it added and with them. From `TOO_CLOSE` on a
 * picture is not shown. The same drawings, style, topic and seed always give the same picture.
 */
import { LAB_MATERIALS, type LabMaterialId } from '@/lib/remix/labMaterials';
import { openStudioField } from '@/lib/remix/labField';
import { linesOf, recipeOfColor, summarizePicture } from '@/lib/remix/pictureSummary';
import { Brush, WetPaper, type PaintStroke } from '@/lib/remix/wetPaint';
import { pictureFromStrokes, type LabPicture } from '@/lib/world/labPicture';
import { MOODS, bloom, clamp, dice, leaf, pick, spiral, type Painting, type Spot } from './artGenerator';
import { alike } from './artGate';
import type { ArtStyle } from './artMemory';

/** From this alike on, a picture counts as a copy of a drawing. */
export const TOO_CLOSE = 0.72;
/** Canvas pixels along the longer edge of a drawing. */
const SIZE = 620;
/** From this size on a line carries the drawing. */
const LARGE = 0.2;

interface Frame { cx: number; cy: number; w: number; h: number }
interface Part extends Frame {
  /** Places with the middle of the drawing at 0, 0 and its longer edge 1. */
  p: Spot[];
  width: number;
  material: LabMaterialId;
  size: number;
  closed: boolean;
}

const away = (a: Spot, b: Spot) => Math.hypot(a.x - b.x, a.y - b.y);

function measure(p: Spot[]): Frame & Pick<Part, 'size' | 'closed'> {
  const xs = p.map((q) => q.x), ys = p.map((q) => q.y);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const size = Math.hypot(x1 - x0, y1 - y0);
  return { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, w: x1 - x0, h: y1 - y0, size, closed: p.length > 3 && away(p[0], p[p.length - 1]) < size * 0.2 };
}

function partsOf(pic: LabPicture): Part[] {
  const edge = Math.max(pic.w, pic.h);
  return linesOf(pic).map((l) => {
    const p: Spot[] = [];
    for (let i = 0; i + 1 < l.p.length; i += 2) p.push({ x: (l.p[i] - pic.w / 2) / edge, y: (l.p[i + 1] - pic.h / 2) / edge });
    const [material] = (Object.entries(recipeOfColor(l.c)) as [LabMaterialId, number][]).sort((a, b) => b[1] - a[1])[0];
    return { p, width: l.s / edge, material, ...measure(p) };
  });
}

const turned = (d: Part[]): Part[] => d.map((q) => {
  const p = q.p.map((v) => ({ x: -v.x, y: v.y }));
  return { ...q, p, ...measure(p) };
});

/** The large lines of two drawings that stand for the same thing: alike in size and place, one for one. */
function matesOf(a: Part[], b: Part[]): { pairs: [Part, Part][]; cost: number } {
  const all: { m: Part; n: Part; cost: number }[] = [];
  for (const m of a) for (const n of b) {
    if (m.closed !== n.closed || Math.min(m.size, n.size) < LARGE) continue;
    const cost = Math.abs(Math.log(m.size / n.size)) + 0.6 * Math.hypot(m.cx - n.cx, m.cy - n.cy);
    if (cost < 0.7) all.push({ m, n, cost });
  }
  all.sort((p, q) => p.cost - q.cost);
  const pairs: [Part, Part][] = [];
  const taken = new Set<Part>();
  let cost = 0;
  for (const c of all) {
    if (pairs.length === 4 || taken.has(c.m) || taken.has(c.n)) continue;
    taken.add(c.m); taken.add(c.n); pairs.push([c.m, c.n]); cost += c.cost;
  }
  return { pairs, cost };
}

/** Move a drawing so that each `from` comes to lie where its `to` is; what is near a line goes along with it. */
function carry(parts: Part[], moves: { from: Part; to: Frame }[]): Part[] {
  return parts.map((part) => {
    const p = part.p.map((q) => {
      let x = 0, y = 0, all = 0;
      for (const { from, to } of moves) {
        const near = part === from ? 0 : Math.min(...from.p.map((o) => away(o, q)));
        const w = 1 / (0.015 + near) ** 3;
        x += (to.cx + (q.x - from.cx) * (to.w / Math.max(from.w, 0.02))) * w;
        y += (to.cy + (q.y - from.cy) * (to.h / Math.max(from.h, 0.02))) * w;
        all += w;
      }
      return { x: x / all, y: y / all };
    });
    return { ...part, p, ...measure(p) };
  });
}

/**
 * A drawing between two others, with lines of both. Their large lines are
 * brought together at `t` of the way; then the first gives its lines, some of
 * them in the other's hand, and the other adds what the first has nothing like.
 */
function blend(a: Part[], other: Part[], t: number, roll: () => number): Part[] {
  const back = turned(other);
  const asIs = matesOf(a, other), round = matesOf(a, back);
  const flip = round.pairs.length > asIs.pairs.length || (round.pairs.length === asIs.pairs.length && round.cost < asIs.cost);
  const b = flip ? back : other;
  const { pairs } = flip ? round : asIs;
  if (!pairs.length) return a;
  const mid = (m: number, n: number) => m + (n - m) * t;
  const frames = pairs.map(([m, n]) => ({ cx: mid(m.cx, n.cx), cy: mid(m.cy, n.cy), w: mid(m.w, n.w), h: mid(m.h, n.h) }));
  const mine = carry(a, pairs.map(([from], i) => ({ from, to: frames[i] })));
  const theirs = carry(b, pairs.map(([, from], i) => ({ from, to: frames[i] })));
  const alikeIn = (q: Part, d: Part[]) => d.find((o) => o.closed === q.closed
    && Math.hypot(o.cx - q.cx, o.cy - q.cy) < 0.06 + 0.5 * Math.max(o.size, q.size) && Math.max(o.size, q.size) < 2.5 * Math.min(o.size, q.size));
  const out = mine.map((q) => {
    const twin = pairs.findIndex(([m]) => m === a[mine.indexOf(q)]);
    return twin >= 0 && roll() < 0.5 ? theirs[b.indexOf(pairs[twin][1])] : q;
  });
  for (const q of theirs) if (!alikeIn(q, mine) && roll() < 0.8) out.push(q);
  return out;
}

/** Other paints for the same lines: some stay, at least one changes. */
function repaint(used: LabMaterialId[], style: ArtStyle, topic: string, roll: () => number): Map<LabMaterialId, LabMaterialId> {
  const ids = LAB_MATERIALS.map((m) => m.id);
  const wanted = (id: LabMaterialId) => (MOODS.some(([m, words]) => m === id && words.test(topic)) ? 3 : 0);
  const change = Math.floor(roll() * used.length);
  const out = new Map<LabMaterialId, LabMaterialId>();
  used.forEach((id, i) => {
    if (i !== change && roll() < 0.5) { out.set(id, id); return; }
    const free = ids.filter((m) => m !== id && ![...out.values()].includes(m));
    const near = out.get(used[0]);
    out.set(id, free.length ? pick(free, (m) => 0.05 + style.materials[m] + (near ? style.pair(near, m) * 0.5 : 0) + wanted(m), roll()) : id);
  });
  return out;
}

function within(at: Spot, ring: Spot[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j];
    if ((a.y > at.y) !== (b.y > at.y) && at.x < ((b.x - a.x) * (at.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** Stripes inside a closed shape. */
function stripes(ring: Spot[], angle: number, gap: number): Spot[][] {
  const c = Math.cos(angle), s = Math.sin(angle);
  const flat = ring.map((q) => ({ x: q.x * c + q.y * s, y: -q.x * s + q.y * c }));
  const ys = flat.map((q) => q.y);
  const out: Spot[][] = [];
  for (let y = Math.min(...ys) + gap; y < Math.max(...ys) - gap * 0.5; y += gap) {
    const hits: number[] = [];
    for (let i = 0, j = flat.length - 1; i < flat.length; j = i++) {
      const a = flat[i], b = flat[j];
      if ((a.y > y) !== (b.y > y)) hits.push(a.x + ((y - a.y) / (b.y - a.y)) * (b.x - a.x));
    }
    hits.sort((a, b) => a - b);
    for (let i = 0; i + 1 < hits.length; i += 2) {
      // Short of the edge, so the shape's own line stays clean.
      const x0 = hits[i] + 9, x1 = hits[i + 1] - 9;
      if (x1 - x0 > 12) out.push([x0, x1].map((x) => ({ x: x * c - y * s, y: x * s + y * c })));
    }
  }
  return out;
}

const mirrored = (pic: LabPicture): LabPicture => ({
  ...pic, strokes: pic.strokes.map((s) => ({ ...s, p: s.p.map((v, i) => (i % 2 ? v : pic.w - v)) })),
});

/** Where the lines are and which way they run; paints left out. */
function shapeOf(pic: LabPicture): number[] {
  const { cells } = summarizePicture(pic);
  return [
    ...cells.map((c) => c.ink),
    ...cells.map((c) => c.ink * c.flow * Math.cos(2 * c.dir)),
    ...cells.map((c) => c.ink * c.flow * Math.sin(2 * c.dir)),
  ];
}

/** How near one picture's lines are to another's, or to its mirror image: 1 for the same. */
export function likeness(a: LabPicture, b: LabPicture): number {
  const shape = shapeOf(a);
  return Math.max(alike(shape, shapeOf(b)), alike(shape, shapeOf(mirrored(b))));
}

/** `bold` is how far it may go from what it learned; 1 is usual. */
export function paintRemix(drawings: LabPicture[], style: ArtStyle, topic: string, seed: string, bold = 1): Painting | null {
  const roll = dice(`remix|${topic}|${seed}`);
  const all = drawings.map(partsOf).filter((d) => d.length);
  if (!all.length) return null;
  const first = Math.floor(roll() * all.length);
  const second = all.length > 1 ? (first + 1 + Math.floor(roll() * (all.length - 1))) % all.length : first;
  const parts = first === second ? all[first] : blend(all[first], all[second], 0.3 + roll() * 0.4, roll);

  const weight = new Map<LabMaterialId, number>();
  for (const q of parts) weight.set(q.material, (weight.get(q.material) ?? 0) + q.size);
  const used = [...weight].sort((a, b) => b[1] - a[1]).map(([id]) => id);
  const paints = repaint(used, style, topic, roll);
  const palette = [...new Set(paints.values())];
  const field = openStudioField(`${topic} ${seed}`.trim(), Object.fromEntries(palette.slice(0, 4).map((id, i) => [id, 1 / (i + 1)])));

  // Other proportions: some places grow, some shrink, and the whole leans. Lines that met still meet.
  const big = parts.filter((q) => q.size > 0.15);
  const swell = Array.from({ length: 3 }, (_, i) => {
    const at = (big.length ? big : parts)[Math.floor(roll() * (big.length || parts.length))];
    return { x: at.cx, y: at.cy, r: 0.2 + roll() * 0.2, by: (i % 2 ? -1 : 1) * (0.25 + roll() * 0.25) * bold };
  });
  const wide = 1 + (roll() - 0.5) * 0.5 * bold, tall = 1 + (roll() - 0.5) * 0.5 * bold;
  const lean = (roll() - 0.5) * 0.5 * bold, turn = (roll() - 0.5) * 0.25 * bold, flip = roll() < 0.4 ? -1 : 1;
  const waves = Array.from({ length: 4 }, () => ({ a: (0.01 + roll() * 0.02) * bold, f: 0.7 + roll() * 1.1, at: roll() * Math.PI * 2 }));
  const wave = (i: number, v: number) => waves[i].a * Math.sin(v * waves[i].f * Math.PI * 2 + waves[i].at);
  const bend = (q: Spot): Spot => {
    let { x, y } = q;
    for (const s of swell) {
      const dx = x - s.x, dy = y - s.y;
      const k = Math.max(-0.6, s.by) * Math.exp(-(dx * dx + dy * dy) / (s.r * s.r));
      x += dx * k; y += dy * k;
    }
    const sx = (x * wide + y * lean) * flip + wave(0, y) + wave(1, x), sy = y * tall + wave(2, x) + wave(3, y);
    return { x: (0.5 + sx * Math.cos(turn) - sy * Math.sin(turn)) * SIZE, y: (0.5 + sx * Math.sin(turn) + sy * Math.cos(turn)) * SIZE };
  };

  const paper = new WetPaper();
  const draw = (id: LabMaterialId, p: Spot[], pressure: number): PaintStroke => {
    const brush = new Brush(paper, id, { ...p[0], pressure }, field.reading(id));
    for (let i = 1; i < p.length; i++) {
      const n = Math.max(1, Math.ceil(away(p[i - 1], p[i]) / 30));
      for (let j = 1; j <= n; j++) {
        brush.moveTo({ x: p[i - 1].x + ((p[i].x - p[i - 1].x) * j) / n, y: p[i - 1].y + ((p[i].y - p[i - 1].y) * j) / n, pressure });
      }
    }
    paper.add(brush.stroke);
    return brush.stroke;
  };

  const shapes = parts.map((q) => {
    // Bent at short steps, so that long straight lines bend too.
    const fine: Spot[] = [q.p[0]];
    for (let i = 1; i < q.p.length; i++) {
      const n = Math.max(1, Math.ceil(away(q.p[i - 1], q.p[i]) * 20));
      for (let j = 1; j <= n; j++) fine.push({ x: q.p[i - 1].x + ((q.p[i].x - q.p[i - 1].x) * j) / n, y: q.p[i - 1].y + ((q.p[i].y - q.p[i - 1].y) * j) / n });
    }
    const p = fine.map(bend);
    return { p, ...measure(p), material: paints.get(q.material)!, pressure: clamp((q.width * SIZE) / 6, 0.3, 2) * (0.85 + roll() * 0.3) };
  });

  // Its own fillings go under the lines, in shapes with nothing else inside them.
  const extra: PaintStroke[] = [];
  const mine = LAB_MATERIALS.map((m) => m.id);
  const open = shapes.filter((s) => s.closed && s.size > 70
    && !shapes.some((o) => o !== s && o.size < s.size && within({ x: o.cx, y: o.cy }, s.p)));
  for (const s of open.slice(0, 6)) {
    const how = roll();
    const id = pick(mine.filter((m) => m !== s.material), (m) => 0.03 + style.materials[m] * 0.5 + style.pair(s.material, m), roll());
    const light = s.pressure * 0.75;
    if (how < 0.5) for (const line of stripes(s.p, roll() * Math.PI, 15 + roll() * 16)) extra.push(draw(id, line, light));
    else if (how < 0.8) for (const k of [0.72, 0.42]) extra.push(draw(id, s.p.map((q) => ({ x: s.cx + (q.x - s.cx) * k, y: s.cy + (q.y - s.cy) * k })), light));
    else if (within({ x: s.cx, y: s.cy }, s.p)) extra.push(draw(id, spiral({ x: s.cx, y: s.cy }, s.size * 0.2, roll() * 6), light));
  }

  const own = shapes.map((s) => draw(s.material, s.p, s.pressure));

  // And small marks beside them, where there is room.
  const dots = shapes.flatMap((s) => s.p);
  const box = measure(dots);
  const xs = dots.map((q) => q.x), ys = dots.map((q) => q.y);
  const x0 = Math.min(...xs), y0 = Math.min(...ys), w = Math.max(...xs) - x0, h = Math.max(...ys) - y0;
  const marks = 2 + Math.floor(roll() * 4);
  const markPaint = pick(mine, (m) => 0.05 + style.materials[m], roll());
  const heavy = shapes.reduce((n, s) => n + s.pressure, 0) / shapes.length;
  for (let i = 0, tries = 0; i < marks && tries < 60; tries++) {
    const at = { x: x0 + roll() * w, y: y0 + roll() * h }, size = clamp(box.size * (0.03 + roll() * 0.04), 12, 50);
    const turnBy = roll() * Math.PI * 2;
    if (dots.some((q) => away(q, at) < size * 1.5 + 8) || shapes.some((s) => s.closed && within(at, s.p))) continue;
    const mark = style.turn > 0.3 ? bloom(at, size, 3 + Math.floor(turnBy) % 3, turnBy)
      : leaf({ x: at.x - (Math.cos(turnBy) * size) / 2, y: at.y - (Math.sin(turnBy) * size) / 2 }, turnBy, size);
    extra.push(draw(markPaint, mark, heavy * 0.8));
    dots.push(...mark);
    i++;
  }

  // Without its own marks, so they can't hide a copy; and with them, as it will be seen.
  const copies = (pic: LabPicture | null) => !pic || drawings.some((d) => likeness(pic, d) >= TOO_CLOSE);
  const picture = pictureFromStrokes([...extra, ...own]);
  return !picture || copies(pictureFromStrokes(own)) || copies(picture) ? null : { picture, q: field.q, materials: palette };
}
