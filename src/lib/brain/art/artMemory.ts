/**
 * artMemory — what Infinity has picked up from people's pictures.
 *
 * Numbers only, and apart from its language: for each finished picture the
 * 8×8 grid, the shape of the lines and the materials are folded into one
 * running average. No picture, line or name is kept, and nothing here is
 * ever sent to a peer.
 *
 * Its own pictures count for little, so the style cannot run away with
 * itself: they are held apart, the last few only, and together never weigh
 * more than `SELF_SHARE` of what people and the starting style weigh.
 *
 * Pure arithmetic.
 */
import { LAB_MATERIALS, type LabMaterialId } from '@/lib/remix/labMaterials';
import { CELLS, GRID, TURN_BINS, type PictureSummary } from '@/lib/remix/pictureSummary';

const N = LAB_MATERIALS.length;

/** One lesson as a flat list of numbers; `AT` says where each part starts. */
export type Lesson = number[];
const AT = {
  ink: 0,
  /** Direction as a doubled angle, so lines drawn either way agree. */
  dirX: CELLS,
  dirY: CELLS * 2,
  crossings: CELLS * 3,
  turns: CELLS * 4,
  length: CELLS * 4 + TURN_BINS,
  width: CELLS * 4 + TURN_BINS + 1,
  lines: CELLS * 4 + TURN_BINS + 2,
  spacing: CELLS * 4 + TURN_BINS + 3,
  clustering: CELLS * 4 + TURN_BINS + 4,
  symmetryLR: CELLS * 4 + TURN_BINS + 5,
  symmetryTB: CELLS * 4 + TURN_BINS + 6,
  materials: CELLS * 4 + TURN_BINS + 7,
  pairs: CELLS * 4 + TURN_BINS + 7 + N,
};
export const LESSON_SIZE = AT.pairs + N * N;

/** People's newest pictures shape the average most, from this many on. */
export const HUMAN_WINDOW = 40;
/** How many of its own pictures it keeps in mind. */
export const SELF_WINDOW = 5;
/** What one of its own pictures weighs, against 1 for a person's. */
export const SELF_WEIGHT = 0.25;
/** The most its own pictures may weigh together, against everything else. */
export const SELF_SHARE = 0.1;
/** The starting style never weighs less than this many pictures. */
export const BASE_WEIGHT = 2;

export interface ArtMemory {
  /** People's pictures learned from, and their running average. */
  humans: number;
  human: Lesson | null;
  self: Lesson[];
}

export const emptyArtMemory = (): ArtMemory => ({ humans: 0, human: null, self: [] });

const round = (v: number) => Math.round(v * 1e4) / 1e4;

export function lessonOf(s: PictureSummary): Lesson {
  const v = new Array<number>(LESSON_SIZE).fill(0);
  s.cells.forEach((c, i) => {
    v[AT.ink + i] = c.ink;
    v[AT.dirX + i] = Math.cos(2 * c.dir) * c.flow;
    v[AT.dirY + i] = Math.sin(2 * c.dir) * c.flow;
    v[AT.crossings + i] = Math.min(20, c.crossings);
  });
  s.turns.forEach((t, i) => { v[AT.turns + i] = t; });
  v[AT.length] = s.length;
  v[AT.width] = s.width;
  v[AT.lines] = s.lines;
  v[AT.spacing] = s.spacing;
  v[AT.clustering] = s.clustering;
  v[AT.symmetryLR] = s.symmetryLR;
  v[AT.symmetryTB] = s.symmetryTB;
  LAB_MATERIALS.forEach((m, i) => { v[AT.materials + i] = s.materials[m.id]; });
  for (const p of s.palette) {
    const held = LAB_MATERIALS.map((m, i) => (p.recipe[m.id] ? i : -1)).filter((i) => i >= 0);
    for (const a of held) for (const b of held) if (a !== b) v[AT.pairs + a * N + b] += p.share;
  }
  return v.map(round);
}

/** Is this a lesson this release can read? Saved ones may be of an older shape. */
export const isLesson = (v: unknown): v is Lesson =>
  Array.isArray(v) && v.length === LESSON_SIZE && v.every((n) => Number.isFinite(n));

export function learnFromPerson(mem: ArtMemory, lesson: Lesson): ArtMemory {
  const humans = mem.humans + 1;
  const part = 1 / Math.min(humans, HUMAN_WINDOW);
  const human = mem.human ? mem.human.map((v, i) => round(v + (lesson[i] - v) * part)) : lesson;
  return { ...mem, humans, human };
}

export function learnFromSelf(mem: ArtMemory, lesson: Lesson): ArtMemory {
  return { ...mem, self: [...mem.self, lesson].slice(-SELF_WINDOW) };
}

/** What each source weighs in the style, adding up to 1. */
export function weights(mem: ArtMemory): { base: number; human: number; self: number } {
  const human = mem.human ? Math.min(mem.humans, HUMAN_WINDOW) : 0;
  const self = Math.min(mem.self.length * SELF_WEIGHT, ((BASE_WEIGHT + human) * SELF_SHARE) / (1 - SELF_SHARE));
  const all = BASE_WEIGHT + human + self;
  return { base: BASE_WEIGHT / all, human: human / all, self: self / all };
}

/** The starting style: lines that turn gently around the middle, every material alike. */
const BASE: Lesson = (() => {
  const v = new Array<number>(LESSON_SIZE).fill(0);
  for (let y = 0; y < GRID; y++) for (let x = 0; x < GRID; x++) {
    const i = y * GRID + x;
    const dx = (x + 0.5) / GRID - 0.5, dy = (y + 0.5) / GRID - 0.5;
    const around = Math.atan2(dy, dx) + Math.PI / 2;
    v[AT.ink + i] = 0.08 + 0.3 * Math.exp(-(dx * dx + dy * dy) * 9);
    v[AT.dirX + i] = 0.6 * Math.cos(2 * around);
    v[AT.dirY + i] = 0.6 * Math.sin(2 * around);
    v[AT.crossings + i] = 1;
  }
  v[AT.turns] = 0.7; v[AT.turns + 1] = 0.2; v[AT.turns + 2] = 0.1;
  v[AT.length] = 0.6; v[AT.width] = 0.009; v[AT.lines] = 26; v[AT.spacing] = 0.08;
  v[AT.clustering] = 0.02; v[AT.symmetryLR] = 0.7; v[AT.symmetryTB] = 0.7;
  for (let a = 0; a < N; a++) {
    v[AT.materials + a] = 1 / N;
    for (let b = 0; b < N; b++) if (a !== b) v[AT.pairs + a * N + b] = 1 / N;
  }
  return v;
})();

export interface ArtStyle {
  ink: number[];
  dirX: number[];
  dirY: number[];
  /** Average crossings in a cell. */
  crossings: number;
  /** Average turn at a corner of a line, in radians. */
  turn: number;
  length: number;
  width: number;
  lines: number;
  symmetryLR: number;
  symmetryTB: number;
  materials: Record<LabMaterialId, number>;
  /** How readily two materials are mixed. */
  pair: (a: LabMaterialId, b: LabMaterialId) => number;
}

/** What Infinity would paint like now. */
export function styleOf(mem: ArtMemory): ArtStyle {
  const w = weights(mem);
  const v = BASE.map((b, i) => {
    let sum = b * w.base + (mem.human?.[i] ?? 0) * w.human;
    for (const s of mem.self) sum += (s[i] * w.self) / mem.self.length;
    return sum;
  });
  const cells = (from: number) => v.slice(from, from + CELLS);
  const index = new Map(LAB_MATERIALS.map((m, i) => [m.id, i]));
  return {
    ink: cells(AT.ink),
    dirX: cells(AT.dirX),
    dirY: cells(AT.dirY),
    crossings: cells(AT.crossings).reduce((a, b) => a + b, 0) / CELLS,
    turn: v.slice(AT.turns, AT.turns + TURN_BINS).reduce((n, t, i) => n + (t * (i + 0.5) * Math.PI) / TURN_BINS, 0),
    length: v[AT.length],
    width: v[AT.width],
    lines: v[AT.lines],
    symmetryLR: v[AT.symmetryLR],
    symmetryTB: v[AT.symmetryTB],
    materials: Object.fromEntries(LAB_MATERIALS.map((m, i) => [m.id, v[AT.materials + i]])) as Record<LabMaterialId, number>,
    pair: (a, b) => v[AT.pairs + index.get(a)! * N + index.get(b)!],
  };
}
