/**
 * bobCat — where Bob the Green Cat is lying aboard The Raven. She has a few
 * favourite spots. Shoo her off one and she gets up and trots to another, well
 * away from whoever shooed her, and there she stays until somebody shoos her
 * again.
 *
 * All that is kept is her last move: from where, to where, and when on the
 * shared clock. It is passed on in presence (`rb`) and the latest one wins, so
 * everyone sees her in the same place, on the way too.
 */
import { BASIN, CONSOLE, DESK, SIDE_CONSOLE } from './shipLayout';

export interface CatPlace {
  /** Where she lies (ship frame, m), and which way she faces. */
  x: number; y: number; z: number; turn: number;
  /** What she makes for, as told to whoever shooed her. */
  name: string;
  /** Her way out on foot from there to the middle of the ship: floor points clear of everything solid. */
  way: ReadonlyArray<readonly [number, number]>;
}

export const CAT_PLACES: readonly CatPlace[] = [
  { name: 'the pilot’s console', x: -1.15, y: CONSOLE.top, z: -16.95, turn: 0.2, way: [[-1.15, -16.1], [-0.85, -14.5], [0, -11.5]] },
  { name: 'the lookout’s console', x: SIDE_CONSOLE.inner + 0.35, y: SIDE_CONSOLE.top, z: -11.5, turn: -1.2, way: [[2.7, -11.4], [0, -11.4]] },
  { name: 'the gym mat', x: -2.75, y: 0.03, z: -3.1, turn: 1.2, way: [[-2, -3.3], [0, -3.3]] },
  { name: 'Lord Edworthy’s desk', x: -1.85, y: DESK.top, z: 5.55, turn: Math.PI, way: [[-1.75, 4.8], [-1.7, 2], [0, 2]] },
  { name: 'the washbasin', x: BASIN.x1 - 0.3, y: BASIN.top, z: 7.25, turn: 1.4, way: [[-3.4, 7.25], [-2.6, 9.2], [0, 9.2]] },
  { name: 'the warm side of the reactor', x: 2.1, y: 0, z: 11.4, turn: -1.4, way: [[1.4, 11.4], [0, 11.4]] },
];

/** How fast she trots (m/s), how high she jumps (m), and how near (m) to whoever shooed her she will not settle. */
const TROT_MS = 2.6;
const LEAP_M = 0.35;
const CLEAR_M = 4;

const STORE_KEY = 'raven-cat-v1';
const AHEAD_S = 10;

/** Her last move: from, to (numbers in `CAT_PLACES`), and when (shared clock, s). */
export interface CatWire { a: number; b: number; t: number }

export function decodeCat(raw: unknown, now: number): CatWire | null {
  if (!raw || typeof raw !== 'object') return null;
  const { a, b, t } = raw as Record<string, unknown>;
  const place = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) < CAT_PLACES.length;
  return place(a) && place(b) && a !== b && typeof t === 'number' && t >= 0 && t <= now + AHEAD_S ? { a, b, t } : null;
}
const later = (a: CatWire, b: CatWire) => a.t > b.t || (a.t === b.t && (a.b > b.b || (a.b === b.b && a.a > b.a)));

type Point = readonly [number, number, number];
interface Path { points: Point[]; ends: number[]; long: number }

/** Every step of the way: off one place, out to the middle of the ship, along her and up to the next. */
export function catPath(a: number, b: number): Path {
  const [from, to] = [CAT_PLACES[a], CAT_PLACES[b]];
  const floor = ([x, z]: readonly [number, number]): Point => [x, 0, z];
  const points: Point[] = [[from.x, from.y, from.z], ...from.way.map(floor), ...[...to.way].reverse().map(floor), [to.x, to.y, to.z]];
  let long = 0;
  const ends = points.slice(1).map((p, i) => (long += Math.hypot(...p.map((v, k) => v - points[i][k]))));
  return { points, ends, long };
}

export interface CatNow { x: number; y: number; z: number; turn: number; walking: boolean }

export class BobCat {
  private move: CatWire | null = null;
  private path: Path | null = null;

  wire = (): CatWire | null => this.move;
  hear(raw: unknown, now: number): void {
    const said = decodeCat(raw, now);
    if (said) this.take(said);
  }
  /** Where this device last knew her to be. */
  recall(now: number): void {
    try { this.hear(JSON.parse(localStorage.getItem(STORE_KEY) ?? 'null'), now); } catch { /* nothing usable */ }
  }
  private take(move: CatWire): void {
    if (this.move && !later(move, this.move)) return;
    this.move = move;
    this.path = catPath(move.a, move.b);
    try { localStorage.setItem(STORE_KEY, JSON.stringify(move)); } catch { /* storage full or blocked */ }
  }

  /** Where she lies, or is on her way to. */
  place = (): CatPlace => CAT_PLACES[this.move?.b ?? 0];

  /** Where she is this moment. `still`: no walking about for someone who has asked for less motion. */
  at(now: number, still = false): CatNow {
    const { x, y, z, turn } = this.place();
    const { move, path } = this;
    const gone = move ? Math.max(0, now - move.t) * TROT_MS : Infinity;
    if (!path || still || gone >= path.long) return { x, y, z, turn, walking: false };
    const i = path.ends.findIndex((e) => gone < e);
    const [p, q] = [path.points[i], path.points[i + 1]];
    const start = i ? path.ends[i - 1] : 0;
    const k = (gone - start) / (path.ends[i] - start);
    const leap = p[1] !== q[1] ? LEAP_M * 4 * k * (1 - k) : 0;
    return {
      x: p[0] + (q[0] - p[0]) * k, y: p[1] + (q[1] - p[1]) * k + leap, z: p[2] + (q[2] - p[2]) * k,
      turn: Math.atan2(q[0] - p[0], q[2] - p[2]), walking: true,
    };
  }

  /** Off she goes, away from whoever stands at (x, z). Returns where to, or null while she is already on her way. */
  shoo(x: number, z: number, now: number, pick = Math.random()): CatPlace | null {
    if (this.at(now).walking) return null;
    const a = this.move?.b ?? 0;
    const free = CAT_PLACES.flatMap((p, i) => (i !== a && Math.hypot(p.x - x, p.z - z) > CLEAR_M ? [i] : []));
    // A clock a little behind the one that moved her last must still count as later.
    this.take({ a, b: free[Math.min(free.length - 1, Math.floor(pick * free.length))], t: Math.max(Math.round(now * 100) / 100, (this.move?.t ?? 0) + 0.01) });
    return this.place();
  }
}
