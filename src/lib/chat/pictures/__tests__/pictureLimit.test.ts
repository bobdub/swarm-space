import { expect, it } from 'vitest';
import { reconcileLiveTimestamp } from '@/lib/time/networkClock';
import { composeLine, type PictureRef } from '../pictureLine';
import { PICTURE_LIMIT, PICTURE_WINDOW_MS, PictureLimit, pictureWait, pictureWaitMessage, type PicturedLine } from '../pictureLimit';

const over = (lines: PicturedLine[]) => new PictureLimit().over(lines);
let made = 0;
const picture = (): PictureRef => ({ hash: (++made).toString(16).padStart(64, '0'), key: 'k'.repeat(43), type: 'png', width: 40, height: 30 });
const line = (id: string, ts: number, count = 4, peerId = 'pat', authorId = 'user-pat') =>
  ({ id, ts, peerId, authorId, text: composeLine('words', Array.from({ length: count }, picture)) });

it('lets the first twelve through and folds the rest, whatever order they arrive in, and never words', () => {
  const lines = [line('d', 4, 1), line('b', 2), line('a', 1), line('talk', 5, 0), line('c', 3)];
  expect([...over(lines)]).toEqual(['d']);
});

it('counts each device apart, even under a borrowed name', () => {
  const flood = ['a', 'b', 'c', 'd'].map((id, i) => line(id, i));
  expect([...over([...flood, line('ann', 9, 4, 'ann', 'user-pat')])]).toEqual(['d']);
});

it('lets more through once the first are old enough, forgiving a clock slightly off', () => {
  const lines = [line('a', 0), line('b', 60_000), line('c', 120_000)];
  expect(over([...lines, line('d', PICTURE_WINDOW_MS - 10_000)]).has('d')).toBe(true);
  expect(over([...lines, line('d', PICTURE_WINDOW_MS - 2_000)]).size).toBe(0);
});

it('keeps its word when the chat drops the oldest lines', () => {
  const limit = new PictureLimit();
  const flood = Array.from({ length: 10 }, (_, i) => line(`l${i}`, i * 1_000));
  expect(limit.over(flood).size).toBe(7);
  expect(limit.over(flood.slice(3)).size).toBe(7);
  expect(limit.over(flood.slice(5)).size).toBe(5);
});

it('judges history that arrives late, and a line sent again with other pictures', () => {
  const limit = new PictureLimit();
  const now = 10 * PICTURE_WINDOW_MS;
  const shown = [line('a', now), line('b', now + 1), line('c', now + 2)];
  expect(limit.over(shown).size).toBe(0);
  expect([...limit.over([...shown, line('old', now - 60_000), line('older', now - PICTURE_WINDOW_MS)])]).toEqual(['old']);
  expect([...limit.over([line('a', now + 3)])]).toEqual(['a']);
});

it('tells the sender how long to wait, and words never wait', () => {
  const own = [line('a', 0), line('b', 60_000), line('c', 60_000)];
  expect(pictureWait(own, 0, 61_000)).toBe(0);
  expect(pictureWait(own, 4, 61_000)).toBe(PICTURE_WINDOW_MS - 61_000);
  expect(pictureWait(own, 4, PICTURE_WINDOW_MS)).toBe(0);
  expect(pictureWait(own.slice(1), PICTURE_LIMIT - 8, 61_000)).toBe(0);
  expect(pictureWaitMessage(239_000)).toBe('Brain Chat takes 12 pictures from one person in 5 minutes. You can send these in about 4 minutes.');
});

it('holds a burst whose stamps are spread as far as a live line may be off', () => {
  const now = 10 * PICTURE_WINDOW_MS;
  const burst = Array.from({ length: 9 }, (_, i) => line(`s${i}`, reconcileLiveTimestamp(now - 120_000 + i * 30_000, now)));
  expect(burst.map((l) => l.ts - now)).toEqual([-120, -90, -60, -30, 0, 30, 60, 90, 120].map((s) => s * 1_000));
  // Handed over one at a time, as they arrive.
  const limit = new PictureLimit();
  let folded = new Set<string>();
  burst.forEach((_, i) => { folded = limit.over(burst.slice(0, i + 1)); });
  expect(folded.size).toBe(6);
});
