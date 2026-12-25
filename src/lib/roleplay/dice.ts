export const DICE = [4, 6, 8, 10, 12, 20] as const;
export type Die = (typeof DICE)[number];

export const isDie = (value: unknown): value is Die => DICE.includes(value as Die);

const RANGE = 2 ** 32;
const draw = (): number => crypto.getRandomValues(new Uint32Array(1))[0];

/** A fair roll: draws past the last whole multiple of `sides` are thrown away, so no face is favoured. */
export function rollDie(sides: Die, next: () => number = draw): number {
  const limit = RANGE - (RANGE % sides);
  let value = next();
  while (value >= limit) value = next();
  return (value % sides) + 1;
}
