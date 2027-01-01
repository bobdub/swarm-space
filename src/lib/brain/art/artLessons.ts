/**
 * artLessons — the words a person taught Infinity to paint.
 *
 * "Teach now", and the name a person gives a drawing in the Lab, keep the lines
 * of that drawing with the words, on this device only: numbers about a picture
 * are enough for a style, not for a cat. `artRemix.ts` makes new pictures of them.
 * A few drawings for each prompt. When there are too many, the oldest named in
 * the Lab go first, then the oldest taught.
 */
import { LAB_MATERIALS } from '@/lib/remix/labMaterials';
import { readPicture, type LabPicture } from '@/lib/world/labPicture';

export interface TaughtDrawing { prompt: string; picture: LabPicture; at: number; named?: boolean }

/** Drawings kept for one prompt, and for all of them together. */
export const PER_PROMPT = 5;
export const MAX_TAUGHT = 40;

const SMALL = new Set(['a', 'an', 'the']);

/** The words that count, in lower case. */
export function wordsOf(text: string): string[] {
  const all = text.normalize('NFKC').toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
  const own = all.filter((w) => !SMALL.has(w));
  return own.length ? own : all;
}

const keyOf = (text: string) => [...new Set(wordsOf(text))].sort().join(' ');
export const samePrompt = (a: string, b: string): boolean => keyOf(a) === keyOf(b);

export function addDrawing(taught: TaughtDrawing[], drawing: TaughtDrawing): TaughtDrawing[] {
  const same = taught.filter((t) => samePrompt(t.prompt, drawing.prompt));
  const gone = new Set(same.slice(0, Math.max(0, same.length - PER_PROMPT + 1)));
  const all = [...taught.filter((t) => !gone.has(t)), drawing];
  while (all.length > MAX_TAUGHT) all.splice(Math.max(0, all.slice(0, -1).findIndex((t) => t.named)), 1);
  return all;
}

const FILLED_IN = new Set(['creation', ...LAB_MATERIALS.map((m) => m.label.toLowerCase())]);
/** A name the Lab fills in by itself, such as "Wood & Gold": it says nothing about the drawing. */
export const isFilledIn = (name: string): boolean => name.split('&').every((part) => FILLED_IN.has(part.trim().toLowerCase()));

/** The drawings for a topic: every taught word is in it, and the closest prompt wins. */
export function drawingsFor(taught: TaughtDrawing[], topic: string): TaughtDrawing[] {
  const asked = new Set(wordsOf(topic));
  let best: TaughtDrawing | null = null, most = 0;
  for (const t of taught) {
    const words = new Set(wordsOf(t.prompt));
    if (words.size >= most && words.size > 0 && [...words].every((w) => asked.has(w))) { best = t; most = words.size; }
  }
  return best ? taught.filter((t) => samePrompt(t.prompt, best!.prompt)) : [];
}

/** Each prompt once, the newest first, with how many drawings it has. */
export function promptsOf(taught: TaughtDrawing[]): { prompt: string; drawings: number }[] {
  const out = new Map<string, { prompt: string; drawings: number }>();
  for (const t of [...taught].reverse()) {
    const key = keyOf(t.prompt);
    const had = out.get(key);
    if (had) had.drawings++; else out.set(key, { prompt: t.prompt, drawings: 1 });
  }
  return [...out.values()];
}

export function readTaught(raw: unknown): TaughtDrawing[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((t): t is TaughtDrawing => typeof t?.prompt === 'string' && wordsOf(t.prompt).length > 0
    && Number.isFinite(t.at) && !!readPicture(t.picture)?.strokes.length).slice(-MAX_TAUGHT);
}
