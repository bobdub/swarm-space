import { expect, it } from 'vitest';
import { CrewNews, SETTLE_MS, SettledNews } from './crewNews';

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

it('tells a change aboard once it has lasted, in the words of the moment it began', () => {
  const ship = new SettledNews();
  const pilot = (who: string | null, now: number) => ship.see('pilot', who, now, (was) => `${was} to ${who} at ${now}`);
  expect(pilot('ann', 0)).toBeNull();
  for (let t = 1000; t < 60_000; t += 3000) {
    expect(pilot(null, t)).toBeNull();
    expect(pilot('ann', t + 2000)).toBeNull();
  }
  pilot(null, 61_000);
  pilot('bo', 62_000);
  expect(pilot('bo', 62_000 + SETTLE_MS)).toBe('ann to bo at 62000');
  expect(pilot('bo', 90_000)).toBeNull();
});

it('tells of what is unusual from the start, and begins afresh after the player was away', () => {
  const ship = new SettledNews();
  const ghost = (is: boolean, now: number) => ship.see('ghost', is, now, () => (is ? 'boo' : null), false);
  ghost(true, 0);
  expect(ghost(true, SETTLE_MS)).toBe('boo');
  ship.away(6000);
  expect(ghost(true, 20_000)).toBeNull();
  ship.away(21_000);
  ship.away(21_000 + SETTLE_MS);
  ghost(true, 30_000);
  expect(ghost(true, 30_000 + SETTLE_MS)).toBe('boo');
});
