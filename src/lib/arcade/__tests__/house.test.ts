import { describe, expect, it } from 'vitest';
import { CARGO_ROUND, cargoCells } from '@/components/brain/machineArt';
import { HOUSE_GAMES } from '../house';
import { beeLap } from '../house/beeLap';
import { HOLD } from '../house/cargo';
import { BEE_START, MAZE, NEST } from '../house/honeyMaze';
import { gameProblem } from '../gameFile';

describe('house games', () => {
  it('fit in the arcade and run as they are, with nothing to fetch', async () => {
    for (const game of HOUSE_GAMES) {
      const html = await game.load();
      expect(gameProblem(html)).toBeNull();
      const page = new DOMParser().parseFromString(html, 'text/html');
      expect(page.querySelector('[src], link')).toBeNull();
      expect(() => new Function(page.querySelector('script')!.textContent!)).not.toThrow();
    }
  });

  it('has a honey maze whose every drop can be reached, with no dead ends', () => {
    const cols = MAZE[0].length;
    expect(MAZE.every((row) => row.length === cols && row === [...row].reverse().join(''))).toBe(true);
    const open = (x: number, y: number) => !'#-'.includes(MAZE[y]?.[(x + cols) % cols] ?? '#');
    const next = (x: number, y: number) => [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]].filter(([a, b]) => open(a, b)).map(([a, b]) => [(a + cols) % cols, b]);
    const seen = new Set<string>();
    const queue = [[...BEE_START]];
    for (let at = queue.pop(); at; at = queue.pop()) {
      if (seen.has(at.join())) continue;
      seen.add(at.join());
      const ways = next(at[0], at[1]);
      expect(ways.length, `dead end at ${at}`).toBeGreaterThan(1);
      queue.push(...ways);
    }
    MAZE.forEach((row, y) => [...row].forEach((c, x) => { if ('.o'.includes(c)) expect(seen.has(`${x},${y}`), `${x},${y}`).toBe(true); }));
    expect(seen.has(NEST.join())).toBe(false);
    expect(MAZE[NEST[1] - 1][NEST[0]]).toBe('-');
  });

  it('shows a bee on its cabinet that eats every drop, tile by tile and never through wax', () => {
    const lap = beeLap();
    const visited = new Set(lap.map((tile) => tile.join()));
    MAZE.forEach((row, y) => [...row].forEach((c, x) => { if (c === '.' || c === 'o') expect(visited).toContain(`${x},${y}`); }));
    lap.forEach(([x, y], i) => {
      const [nx, ny] = lap[(i + 1) % lap.length];
      expect(Math.abs(nx - x) + Math.abs(ny - y)).toBe(1);
      expect('#-').not.toContain(MAZE[y][x]);
    });
  });

  it('give one game for a coin: when it is over, no key or touch starts another', async () => {
    for (const game of HOUSE_GAMES) {
      const script = new DOMParser().parseFromString(await game.load(), 'text/html').querySelector('script')!.textContent!;
      // Only a machine that has just been opened can begin.
      expect(script.match(/\bbegin\(\)/g), game.id).toHaveLength(2);
      expect(script, game.id).toMatch(/mode === 'ready'\) (\{ )?begin\(\)/);
      expect(script, game.id).toMatch(/finish\(score\)/);
    }
  });

  it('show a round of Cargo Drop that fills three decks exactly', () => {
    const filled = CARGO_ROUND.flatMap(({ piece, x, y, turns }) => cargoCells(piece, turns).map(([i, j]) => `${x + i},${y + j}`));
    const decks = [HOLD.rows - 3, HOLD.rows - 2, HOLD.rows - 1].flatMap((y) => Array.from({ length: HOLD.cols }, (_, x) => `${x},${y}`));
    expect([...filled].sort()).toEqual(decks.sort());
  });
});
