import { expect, it } from 'vitest';
import { composeLine, type PictureRef } from '../pictureLine';
import { PICTURE_GAP_MS, PicturePace, pictureWait, pictureWaitMessage, type PicturedLine } from '../picturePace';

const picturesTooSoon = (lines: PicturedLine[]) => new PicturePace().tooSoon(lines);
let made = 0;
const picture = (): PictureRef => ({ hash: (++made).toString(16).padStart(64, '0'), key: 'k'.repeat(43), type: 'png', width: 40, height: 30 });
const line = (id: string, ts: number, count = 4, peerId = 'pat', authorId = 'user-pat') =>
  ({ id, ts, peerId, authorId, text: composeLine('words', Array.from({ length: count }, picture)) });

it('has no limit on how many, as long as each post waits', () => {
  expect(picturesTooSoon(Array.from({ length: 50 }, (_, i) => line(`l${i}`, i * PICTURE_GAP_MS))).size).toBe(0);
});

it('folds what comes too soon, whatever order it arrives in, and never words', () => {
  const lines = [line('c', 2_000), line('a', 0), line('talk', 500, 0), line('b', 1_000)];
  expect([...picturesTooSoon(lines)]).toEqual(['b', 'c']);
});

it('lets one post through each time during a flood', () => {
  const flood = Array.from({ length: 61 }, (_, i) => line(`l${i}`, i * 1_000));
  expect(flood.length - picturesTooSoon(flood).size).toBe(3);
});

it('keeps its word when the chat drops the oldest lines', () => {
  const pace = new PicturePace();
  const flood = Array.from({ length: 10 }, (_, i) => line(`l${i}`, i * 1_000));
  expect(pace.tooSoon(flood).size).toBe(9);
  expect(pace.tooSoon(flood.slice(1)).size).toBe(9);
  expect(pace.tooSoon(flood.slice(5)).size).toBe(5);
});

it('judges history that arrives late, and a line sent again with other pictures', () => {
  const pace = new PicturePace();
  const first = line('a', 60_000);
  expect(pace.tooSoon([first]).size).toBe(0);
  expect([...pace.tooSoon([first, line('old', 50_000), line('older', 0)])]).toEqual(['old']);
  expect([...pace.tooSoon([line('a', 61_000)])]).toEqual(['a']);
});

it('counts each device apart, even under a borrowed name', () => {
  expect([...picturesTooSoon([line('a', 0), line('b', 1), line('ann', 2, 4, 'ann', 'user-pat')])]).toEqual(['b']);
});

it('forgives a clock that is slightly off', () => {
  expect(picturesTooSoon([line('a', 0), line('b', PICTURE_GAP_MS - 2_000)]).size).toBe(0);
});

it('tells the sender how long to wait', () => {
  const own = [line('a', 0), line('talk', 20_000, 0)];
  expect(pictureWait([], 5)).toBe(0);
  expect(pictureWait(own, 18_000)).toBe(12_000);
  expect(pictureWait(own, PICTURE_GAP_MS)).toBe(0);
  expect(pictureWait([line('ahead', 99_000)], 10_000)).toBe(PICTURE_GAP_MS);
  expect(pictureWaitMessage(11_200)).toBe('You can post pictures here again in 12 seconds. They are kept in the message box.');
});
