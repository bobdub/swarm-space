import { expect, it } from 'vitest';
import { composeLine, type PictureRef } from '../pictureLine';
import { linesOverPictureLimit, PICTURE_LIMIT, PICTURE_WINDOW_MS, pictureWait, pictureWaitMessage } from '../pictureLimit';

let made = 0;
const picture = (): PictureRef => ({ hash: (++made).toString(16).padStart(64, '0'), key: 'k'.repeat(43), type: 'png', width: 40, height: 30 });
const line = (id: string, ts: number, count: number, peerId = 'pat', authorId = 'user-pat') =>
  ({ id, ts, peerId, authorId, text: composeLine('', Array.from({ length: count }, picture)) });

it('lets the first twelve through and folds the rest, whatever order they arrive in', () => {
  const lines = [line('d', 4, 1), line('b', 2, 4), line('a', 1, 4), line('c', 3, 4)];
  expect([...linesOverPictureLimit(lines)]).toEqual(['d']);
});

it('counts each device apart, even under a borrowed name', () => {
  const flood = ['a', 'b', 'c', 'd'].map((id, i) => line(id, i, 4));
  expect([...linesOverPictureLimit([...flood, line('ann', 9, 4, 'ann', 'user-pat')])]).toEqual(['d']);
});

it('lets more through once the first are old enough', () => {
  const lines = [line('a', 0, 4), line('b', 1_000, 4), line('c', 2_000, 4)];
  expect(linesOverPictureLimit([...lines, line('d', PICTURE_WINDOW_MS - 1, 4)]).has('d')).toBe(true);
  expect(linesOverPictureLimit([...lines, line('d', PICTURE_WINDOW_MS, 4)]).size).toBe(0);
});

it('tells the sender how long to wait, and words never wait', () => {
  const own = [line('a', 0, 4), line('b', 60_000, 4), line('c', 60_000, 4)];
  expect(pictureWait(own, 0, 61_000)).toBe(0);
  expect(pictureWait(own, 4, 61_000)).toBe(PICTURE_WINDOW_MS - 61_000);
  expect(pictureWait(own, 4, PICTURE_WINDOW_MS)).toBe(0);
  expect(pictureWait(own.slice(1), PICTURE_LIMIT - 8, 61_000)).toBe(0);
  expect(pictureWaitMessage(239_000)).toBe('Brain Chat takes 12 pictures from one person in 5 minutes. You can send these in about 4 minutes.');
});
