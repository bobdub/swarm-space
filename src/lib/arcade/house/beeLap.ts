import { BEE_START, MAZE } from './honeyMaze';

type Tile = readonly [number, number];
const key = ([x, y]: Tile) => `${x},${y}`;

/** The shortest way from a tile to the nearest one that is `wanted`, without the tile itself. */
function wayTo(from: Tile, wanted: (tile: Tile) => boolean): Tile[] | null {
  const ways: Tile[][] = [[from]];
  const seen = new Set([key(from)]);
  for (const way of ways) {
    const [x, y] = way[way.length - 1];
    if (way.length > 1 && wanted([x, y])) return way.slice(1);
    for (const next of [[x - 1, y], [x, y + 1], [x + 1, y], [x, y - 1]] as const) {
      if ('#-'.includes(MAZE[next[1]]?.[next[0]] || '#') || seen.has(key(next))) continue;
      seen.add(key(next));
      ways.push([...way, next]);
    }
  }
  return null;
}

/** A whole round for the cabinet's screen, tile by tile: always on to the nearest drop, and back to the start when all are eaten. */
export function beeLap(): Tile[] {
  const left = new Set(MAZE.flatMap((row, y) => [...row].flatMap((c, x) => (c === '.' || c === 'o' ? [key([x, y])] : []))));
  const lap: Tile[] = [BEE_START];
  while (left.size) {
    const way = wayTo(lap[lap.length - 1], (tile) => left.has(key(tile)));
    if (!way) break;
    for (const tile of way) { lap.push(tile); left.delete(key(tile)); }
  }
  // The start itself is already the first tile.
  const home = key(lap[lap.length - 1]) === key(BEE_START) ? [] : wayTo(lap[lap.length - 1], (tile) => key(tile) === key(BEE_START));
  return [...lap, ...(home ?? [])].slice(0, -1);
}
