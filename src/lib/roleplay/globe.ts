/** Places on the hologram: unit vectors from its centre. */
export type Place = [number, number, number];

/** Newcomers land on the side that faces the opening view, within this angle of its middle. */
const LANDING: Place = [0, 0.72, 0.694];
const LANDING_ANGLE = 0.52;
/** Pieces closer than this overlap. */
export const PIECE_GAP = 0.2;

const round = (n: number) => Math.round(n * 1e4) / 1e4;

export function toPlace(x: number, y: number, z: number): Place | null {
  const length = Math.hypot(x, y, z);
  if (!Number.isFinite(length) || length <= 1e-6) return null;
  // A place already rounded is a hair off unit length. Scaling it again would move it, and devices would disagree.
  const scale = Math.abs(length - 1) <= 1e-4 ? 1 : length;
  return [round(x / scale), round(y / scale), round(z / scale)];
}

export function readPlace(raw: unknown): Place | null {
  return Array.isArray(raw) && raw.length === 3 && raw.every((n) => typeof n === 'number')
    ? toPlace(raw[0], raw[1], raw[2]) : null;
}

export const distance = (a: Place, b: Place): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** A landing place with as much room around it as a few tries can find. */
export function landingPlace(taken: Place[], random: () => number = Math.random): Place {
  let best: Place = LANDING;
  let bestRoom = -1;
  for (let i = 0; i < 24; i += 1) {
    const angle = LANDING_ANGLE * Math.sqrt(random());
    const turn = random() * Math.PI * 2;
    // Two directions square to LANDING: the x axis, and across it.
    const side = Math.sin(angle) * Math.cos(turn);
    const along = Math.sin(angle) * Math.sin(turn);
    const place = toPlace(
      side,
      LANDING[1] * Math.cos(angle) + LANDING[2] * along,
      LANDING[2] * Math.cos(angle) - LANDING[1] * along,
    )!;
    const room = Math.min(2, ...taken.map((t) => distance(t, place)));
    if (room > bestRoom) { best = place; bestRoom = room; }
  }
  return best;
}
