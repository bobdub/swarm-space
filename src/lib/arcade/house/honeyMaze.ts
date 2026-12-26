/** The maze of Honey Chase: played in the game, and shown on its cabinet. */

/** The left half of the maze with its middle column; the right half mirrors it. `#` wax, `.` nectar, `o` royal jelly, `-` the nest's door, space bare. */
const HALF = [
  '##########',
  '#........#',
  '#.##.###.#',
  '#o##.###.#',
  '#.........',
  '#.##.#.###',
  '#....#...#',
  '####.###.#',
  '####.#    ',
  '####.# ##-',
  '    .  #  ',
  '####.# ###',
  '####.#    ',
  '#........#',
  '#.##.###.#',
  '#o.#..... ',
  '##.#.#.###',
  '#....#...#',
  '#.######.#',
  '#.........',
  '##########',
];
export const MAZE: readonly string[] = HALF.map((row) => row + [...row.slice(0, -1)].reverse().join(''));
/** Column and row where the bee starts, and the middle of the wasps' nest. */
export const BEE_START = [9, 15] as const;
export const NEST = [9, 10] as const;
