/**
 * labPicture — a Lab drawing small enough to live on a wall.
 *
 * A picture made in the Lab keeps its strokes, not a bitmap: they travel
 * inside the wall's own placement record, so every peer who sees the wall
 * sees the picture without a post, a file or a second sync path. That is
 * why it is thinned to `MAX_POINTS`, and why anything read from a record
 * goes through `readPicture`: records come from peers.
 */
import type { Prefab } from '@/lib/brain/prefabHouseCatalog';

export interface PictureStroke {
  /** Colour, `#rrggbb`. */
  c: string;
  /** Line width, in picture units. */
  s: number;
  /** x0, y0, x1, y1, … in picture units. */
  p: number[];
}

export interface LabPicture {
  /** Size in picture units; the longer edge is `PICTURE_EDGE`. */
  w: number;
  h: number;
  /** Paper colour, `#rrggbb`. */
  bg: string;
  strokes: PictureStroke[];
}

/** What the Lab canvas hands over: one freehand line in canvas pixels. */
export interface DrawnStroke {
  color: string;
  points: { x: number; y: number; pressure: number }[];
  /** Where paint mixed: from this point on the line has another colour. */
  mixes?: { from: number; color: string }[];
}

export const PICTURE_EDGE = 1000;
export const MAX_STROKES = 300;
export const MAX_POINTS = 900;
/** Lines a picture may be cut into for its mixed colours, when it has fewer lines itself. */
const MAX_PIECES = 160;
export const PAPER = '#f3ead6';
/** Thinnest line that still reads from across a room, in picture units. */
const MIN_LINE = 7;
const HEX = /^#[0-9a-f]{6}$/i;

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Ramer–Douglas–Peucker over a flat x, y list. */
function thin(p: number[], eps: number): number[] {
  const n = p.length / 2;
  if (n <= 2) return p;
  const keep = new Uint8Array(n);
  keep[0] = keep[n - 1] = 1;
  const stack: [number, number][] = [[0, n - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const ax = p[a * 2], ay = p[a * 2 + 1];
    const dx = p[b * 2] - ax, dy = p[b * 2 + 1] - ay;
    const len2 = dx * dx + dy * dy;
    let far = -1, farD = eps;
    for (let i = a + 1; i < b; i++) {
      const px = p[i * 2] - ax, py = p[i * 2 + 1] - ay;
      const t = len2 > 0 ? clamp((px * dx + py * dy) / len2, 0, 1) : 0;
      const d = Math.hypot(px - t * dx, py - t * dy);
      if (d > farD) { farD = d; far = i; }
    }
    if (far > 0) { keep[far] = 1; stack.push([a, far], [far, b]); }
  }
  const out: number[] = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(p[i * 2], p[i * 2 + 1]);
  return out;
}

type Point = DrawnStroke['points'][number];
interface Piece { color: string; points: Point[] }

const lengthOf = (p: Point[]) => {
  let d = 0;
  for (let i = 1; i < p.length; i++) d += Math.hypot(p[i].x - p[i - 1].x, p[i].y - p[i - 1].y);
  return d;
};

/** One line as its pieces of one colour; neighbours share the point where they meet. */
function piecesOf(s: DrawnStroke): Piece[] {
  const out: Piece[] = [];
  const cuts = [{ from: 0, color: s.color }, ...(s.mixes ?? [])];
  cuts.forEach((cut, i) => {
    const points = s.points.slice(cut.from, (cuts[i + 1]?.from ?? s.points.length - 1) + 1);
    if (points.length > 1) out.push({ color: cut.color, points });
  });
  return out;
}

/** Give pieces shorter than `min` to their neighbour in the same line. */
function joinShort(pieces: Piece[], min: number): Piece[] {
  const out: Piece[] = [];
  for (const piece of pieces) {
    const last = out[out.length - 1];
    if (last && lengthOf(piece.points) < min) last.points = last.points.concat(piece.points.slice(1));
    else if (last && lengthOf(last.points) < min) {
      out[out.length - 1] = { color: piece.color, points: last.points.concat(piece.points.slice(1)) };
    } else out.push({ ...piece });
  }
  return out;
}

/** Every line in pieces of one colour, the smallest mixes given up first when there are too many. */
function splitByColor(lines: DrawnStroke[]): { piece: Piece; line: DrawnStroke }[] {
  const most = Math.max(lines.length, MAX_PIECES);
  let split = lines.map(piecesOf);
  for (let min = 2; split.reduce((n, p) => n + p.length, 0) > most; min *= 1.5) {
    split = split.map((p) => joinShort(p, min));
  }
  return split.flatMap((pieces, i) => pieces.map((piece) => ({ piece, line: lines[i] })));
}

/** Turn what was drawn into a picture, cropped to the drawing with a margin. */
export function pictureFromStrokes(drawn: DrawnStroke[]): LabPicture | null {
  let lines = drawn.filter((s) => s?.points?.length > 1);
  if (!lines.length) return null;
  if (lines.length > MAX_STROKES) {
    // Keep the lines with the most in them, in the order they were drawn.
    const kept = new Set([...lines].sort((a, b) => b.points.length - a.points.length).slice(0, MAX_STROKES));
    lines = lines.filter((s) => kept.has(s));
  }
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const s of lines) for (const q of s.points) {
    x0 = Math.min(x0, q.x); x1 = Math.max(x1, q.x);
    y0 = Math.min(y0, q.y); y1 = Math.max(y1, q.y);
  }
  const pad = Math.max(x1 - x0, y1 - y0, 40) * 0.08;
  // No thinner than 2:1 either way, so a single line still makes a picture.
  const long = Math.max(x1 - x0, y1 - y0) + pad * 2;
  const wide = Math.max(x1 - x0 + pad * 2, long / 2);
  const tall = Math.max(y1 - y0 + pad * 2, long / 2);
  const left = (x0 + x1 - wide) / 2, top = (y0 + y1 - tall) / 2;
  const k = PICTURE_EDGE / long;
  const full = splitByColor(lines).map(({ piece, line }) => ({
    c: HEX.test(piece.color) ? piece.color : '#444444',
    s: Math.round(Math.max(MIN_LINE, Math.max(1.5, line.points[line.points.length - 1].pressure * 6) * k)),
    p: piece.points.flatMap((q) => [Math.round((q.x - left) * k), Math.round((q.y - top) * k)]),
  }));
  let strokes = full;
  for (let eps = 1.5; ; eps *= 1.6) {
    strokes = full.map((s) => ({ ...s, p: thin(s.p, eps) }));
    // Past this every line is down to its ends (at most MAX_STROKES × 2 points).
    if (strokes.reduce((a, s) => a + s.p.length / 2, 0) <= MAX_POINTS || eps > PICTURE_EDGE) break;
  }
  return { w: Math.round(wide * k), h: Math.round(tall * k), bg: PAPER, strokes };
}

const checked = new WeakMap<object, LabPicture | null>();

/** A picture from a saved or received record, or null when it isn't a sound one. */
export function readPicture(raw: unknown): LabPicture | null {
  if (!raw || typeof raw !== 'object') return null;
  const seen = checked.get(raw);
  if (seen !== undefined) return seen;
  const pic = checkPicture(raw as Partial<LabPicture>);
  checked.set(raw, pic);
  return pic;
}

function checkPicture(r: Partial<LabPicture>): LabPicture | null {
  const edge = (v: unknown): v is number =>
    typeof v === 'number' && v >= PICTURE_EDGE / 4 && v <= PICTURE_EDGE + 1;
  if (!edge(r.w) || !edge(r.h) || typeof r.bg !== 'string' || !HEX.test(r.bg)) return null;
  if (!Array.isArray(r.strokes) || r.strokes.length > MAX_STROKES) return null;
  let points = 0;
  for (const s of r.strokes) {
    if (!s || typeof s.c !== 'string' || !HEX.test(s.c) || !Number.isFinite(s.s)) return null;
    if (!Array.isArray(s.p) || s.p.length < 4 || s.p.length % 2) return null;
    points += s.p.length / 2;
    if (points > MAX_POINTS || !s.p.every((v) => Number.isFinite(v))) return null;
  }
  return r as LabPicture;
}

/**
 * The picture a Lab creation carries, or null when it isn't one. Pictures
 * made before drawings were kept have no strokes to show, so they hang as
 * a plain panel in their material's colour.
 */
export function pictureOfPrefab(prefab: Prefab | null | undefined): LabPicture | null {
  if (!prefab) return null;
  if (prefab.picture) return readPicture(prefab.picture);
  const old = prefab.id.startsWith('mint:') && prefab.width === 1.2 && prefab.height === 0.8 && prefab.depth === 0.05;
  if (!old) return null;
  let blank = oldPictures.get(prefab);
  if (!blank) {
    blank = { w: PICTURE_EDGE, h: 667, bg: HEX.test(prefab.color) ? prefab.color : PAPER, strokes: [] };
    oldPictures.set(prefab, blank);
  }
  return blank;
}
const oldPictures = new WeakMap<Prefab, LabPicture>();

/** Paint a picture over a whole 2D canvas. */
export function drawPicture(ctx: CanvasRenderingContext2D, pic: LabPicture): void {
  const { width, height } = ctx.canvas;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = pic.bg;
  ctx.fillRect(0, 0, width, height);
  ctx.setTransform(width / pic.w, 0, 0, height / pic.h, 0, 0);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const s of pic.strokes) {
    ctx.strokeStyle = s.c;
    ctx.lineWidth = clamp(s.s, 1, 80);
    ctx.beginPath();
    ctx.moveTo(s.p[0], s.p[1]);
    for (let i = 2; i < s.p.length; i += 2) ctx.lineTo(s.p[i], s.p[i + 1]);
    ctx.stroke();
  }
}

/** How big a picture hangs in the room it is given (m), frame included. */
export function hungSize(pic: LabPicture, maxW: number, maxH: number): { width: number; height: number } {
  const k = Math.min(Math.min(maxW, 1.8) / pic.w, Math.min(maxH, 1.3) / pic.h);
  return { width: pic.w * k, height: pic.h * k };
}
