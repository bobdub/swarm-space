import { expect, it } from 'vitest';
import { CrewNews, SETTLE_MS } from './crewNews';

it('says nothing of those already aboard, nor of a crewmate who drops out and returns again and again', () => {
  const news = new CrewNews();
  const told = [];
  for (let t = 0; t <= 120_000; t += 500) told.push(...news.look(t % 6000 < 4500 ? ['ann', 'bo'] : ['bo'], t));
  expect(told).toEqual([]);
});

it('tells once, five seconds after somebody left or came', () => {
  const news = new CrewNews();
  news.look(['ann'], 0);
  expect(news.look(['bo'], 1000)).toEqual([]);
  expect(news.look(['bo'], 1000 + SETTLE_MS - 1)).toEqual([]);
  expect(news.look(['bo'], 1000 + SETTLE_MS)).toEqual([{ id: 'bo', came: true }, { id: 'ann', came: false }]);
  expect(news.look(['bo'], 60_000)).toEqual([]);
});

it('starts the wait afresh for a passer-by who comes back later', () => {
  const news = new CrewNews();
  news.look([], 0);
  news.look(['ann'], 1000);
  news.look([], 2000);
  expect(news.look(['ann'], 30_000)).toEqual([]);
  expect(news.look(['ann'], 30_000 + SETTLE_MS)).toEqual([{ id: 'ann', came: true }]);
});

it('keeps what was told while the player’s own place flickers, and forgets it once they have left', () => {
  const news = new CrewNews();
  news.look(['ann'], 0);
  news.look(null, 1000);
  news.look([], 1500);
  expect(news.look(['ann'], 2000)).toEqual([]);
  expect(news.look(['ann'], 20_000)).toEqual([]);
  news.look(null, 21_000);
  news.look(null, 21_000 + SETTLE_MS);
  expect(news.look([], 27_000)).toEqual([]);
  expect(news.look([], 60_000)).toEqual([]);
});
