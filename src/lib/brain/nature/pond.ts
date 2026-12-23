/**
 * The village pond, in the shared village anchor's tangent frame (m).
 * Kept in its own tiny module so land rules can read it without pulling
 * in the biome seeder. Its bed and water are in `pondCarve.ts`.
 */
export const POND_CENTRE = { right: 0, forward: -30 } as const;
export const POND_RADIUS = 5.5;
/** Where the bank meets the meadow: nothing outside this is the pond's. */
export const POND_RIM_M = POND_RADIUS + 1.25;
