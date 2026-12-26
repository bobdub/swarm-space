/** What Cargo Drop is played with, in the game and on its cabinet's screen. */

/** The cargo, as it comes off the crane. `#` is a crate. */
export const CARGO: ReadonlyArray<{ color: string; rows: readonly string[] }> = [
  { color: '#c08457', rows: ['####'] },
  { color: '#d4a017', rows: ['##', '##'] },
  { color: '#9f7aea', rows: ['.#.', '###'] },
  { color: '#e07a3f', rows: ['..#', '###'] },
  { color: '#4f86c6', rows: ['#..', '###'] },
  { color: '#58a65c', rows: ['.##', '##.'] },
  { color: '#c94f4f', rows: ['##.', '.##'] },
  { color: '#38a3a5', rows: ['###'] },
  { color: '#94a3b8', rows: ['#.', '##'] },
];
export const HOLD = { cols: 9, rows: 18 } as const;
