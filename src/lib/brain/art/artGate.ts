/**
 * artGate — is one of Infinity's pictures worth showing, and worth learning from?
 *
 * The same rules for both: a picture that is nearly empty, painted over,
 * all one colour or a repeat is neither shown nor learned. Pure arithmetic.
 */
import type { PictureSummary } from '@/lib/remix/pictureSummary';

export const MIN_INK = 0.03;
export const MAX_INK = 0.6;
/** Fewest colours, counted so that one that covers nearly everything counts as one. */
export const MIN_COLORS = 1.5;
/** From this alike on, two pictures are the same picture. */
export const SAME = 0.93;
/** How many of its last pictures a new one is held against. */
export const RECENT = 12;

export type GateVerdict = 'ok' | 'empty' | 'full' | 'one-color' | 'repeat';

/** A picture's look in short: ink and direction of each cell, then its materials. */
export function signatureOf(s: PictureSummary): number[] {
  const r = (v: number) => Math.round(v * 100) / 100;
  return [
    ...s.cells.map((c) => r(c.ink)),
    ...s.cells.map((c) => r(c.ink * c.flow * Math.cos(2 * c.dir))),
    ...s.cells.map((c) => r(c.ink * c.flow * Math.sin(2 * c.dir))),
    ...Object.values(s.materials).map(r),
  ];
}

/** 1 for the same look, towards 0 for nothing in common. */
export function alike(a: number[], b: number[]): number {
  if (a.length !== b.length) return 0;
  let dot = 0, aa = 0, bb = 0;
  for (let i = 0; i < a.length; i++) { dot += a[i] * b[i]; aa += a[i] * a[i]; bb += b[i] * b[i]; }
  return aa > 0 && bb > 0 ? Math.max(0, dot / Math.sqrt(aa * bb)) : 0;
}

export function judge(s: PictureSummary, recent: number[][]): GateVerdict {
  if (s.ink < MIN_INK) return 'empty';
  if (s.ink > MAX_INK) return 'full';
  if (s.colors < MIN_COLORS) return 'one-color';
  const look = signatureOf(s);
  return recent.some((r) => alike(look, r) >= SAME) ? 'repeat' : 'ok';
}
