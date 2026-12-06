/**
 * seaChannels — deep-water straits cut between the land masses.
 *
 * The continents noise grows its land masses close together, and where
 * two coasts meet their beach shelves merge into a band of shallows (or a
 * low neck of land) too shallow for a keel. Between ~55° N and ~60° S
 * those necks walled the sea into basins: the only way round the world by
 * boat was up past the polar circle.
 *
 * This module lists a handful of straits that open the sea up again. Each
 * one is a short polyline of Earth-local unit normals; along it the
 * continents value is pressed down to a channel floor (`CHANNEL_FLOOR_VALUE`,
 * ≈ 6 m of water) and rises back through the beach on either bank, so a
 * strait looks like the rest of the coast and is wide enough to tack a
 * boat through (≈ 40 m of sailable water). A channel only ever makes the
 * sea deeper: where the water is already deeper than the channel, it does
 * nothing.
 *
 * The polylines were planned offline from the terrain itself: first every
 * narrow neck where two stretches of sea come within ~260 m of each other
 * but are kilometres apart by water, then the cheapest lanes (shallows
 * before land) that close an east–west loop around the equator band and
 * the southern band. The village island and the volcano were kept clear.
 * They are baked here as constants, so every peer carves the same
 * channels with nothing sent and nothing computed at start-up; the
 * arithmetic below is + × and √ only, so it rounds identically on every
 * engine.
 *
 * Pure data — imported by `surfaceProfile.ts` (which earth.ts imports), so
 * it must not import earth.ts: `CHANNEL_PLANET_RADIUS_M` mirrors
 * EARTH_RADIUS and a test keeps the two equal.
 */
import type { Vec3 } from './earth';

/** Planet radius (m) the channel widths are measured on (= EARTH_RADIUS). */
export const CHANNEL_PLANET_RADIUS_M = 1700;
/** Continents value on a channel's centre line: ≈ 6 m of water. */
export const CHANNEL_FLOOR_VALUE = 0.4;
/** Continents value the banks climb back to (dry land, above the beach). */
export const CHANNEL_BANK_VALUE = 0.62;
/** Half-width (m) of the flat channel floor. */
export const CHANNEL_CORE_HALF_M = 30;
/** Half-width (m) at which the banks reach `CHANNEL_BANK_VALUE`. */
export const CHANNEL_BANK_HALF_M = 75;

/** Strait centre lines, Earth-local unit normals (approximate length). */
export const SEA_CHANNELS: ReadonlyArray<ReadonlyArray<Vec3>> = [
  [[-0.797340, 0.599792, -0.067072], [-0.808018, 0.581270, -0.096081]], // 61 m
  [[0.166777, -0.861056, -0.480383], [0.141889, -0.877652, -0.457816]], // 64 m
  [[0.450055, -0.702099, -0.551822], [0.427771, -0.736148, -0.524499]], // 83 m
  [[-0.377849, -0.819110, 0.431613], [-0.343142, -0.853589, 0.391968]], // 107 m
  [[-0.934231, -0.265743, 0.237892], [-0.903462, -0.345103, 0.254285]], // 147 m
  [[0.669805, -0.252970, 0.698117], [0.612199, -0.337808, 0.714911]], // 177 m
  [[-0.848239, 0.527094, 0.051608], [-0.764006, 0.639947, 0.082232]], // 245 m
  [[0.687032, -0.554407, -0.469701], [0.796714, -0.455713, -0.396955]], // 280 m
  [[0.455683, 0.475515, -0.752488], [0.582062, 0.406509, -0.704240]], // 258 m
  [[-0.617087, -0.458242, 0.639701], [-0.705375, -0.498392, 0.504035]], // 284 m
  [[-0.536278, -0.364734, -0.761167], [-0.622998, -0.364877, -0.691909], [-0.691909, -0.364877, -0.622998], [-0.704305, -0.351842, -0.616573], [-0.725736, -0.351800, -0.591222]], // 443 m
  [[-0.758133, -0.526888, -0.384219], [-0.776910, -0.526888, -0.344674]], // 74 m
  [[-0.780843, -0.526755, -0.335877], [-0.816969, -0.526956, -0.234262], [-0.840180, -0.526755, -0.128944]], // 367 m
  [[-0.697299, -0.492544, 0.520744], [-0.678116, -0.483058, 0.553907]], // 67 m
  [[-0.654719, -0.474194, 0.588628], [-0.632250, -0.464635, 0.619979]], // 68 m
  [[0.192458, -0.845961, -0.497302], [0.111264, -0.845961, -0.521507]], // 144 m

];

interface Seg {
  a: Vec3;
  /** b − a */
  ab: Vec3;
  abLen2: number;
  /** Bounding sphere (chord space) for a cheap early-out. */
  mid: Vec3;
  reach2: number;
}

let _segs: Seg[] | null = null;

function segments(): Seg[] {
  if (_segs) return _segs;
  const bank = CHANNEL_BANK_HALF_M / CHANNEL_PLANET_RADIUS_M;
  const out: Seg[] = [];
  for (const line of SEA_CHANNELS) {
    for (let i = 0; i + 1 < line.length; i++) {
      const a = line[i];
      const b = line[i + 1];
      const ab: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const abLen2 = ab[0] * ab[0] + ab[1] * ab[1] + ab[2] * ab[2];
      const mid: Vec3 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
      const reach = Math.sqrt(abLen2) / 2 + bank * 1.05;
      out.push({ a, ab, abLen2, mid, reach2: reach * reach });
    }
  }
  _segs = out;
  return out;
}

function smoothstep(min: number, max: number, v: number): number {
  const t = Math.max(0, Math.min(1, (v - min) / (max - min)));
  return t * t * (3 - 2 * t);
}

/**
 * Distance (m along the surface, chord approximation — the straits are a
 * few hundred metres long on a 1700 m planet) from `n` to the nearest
 * channel centre line; Infinity when beyond every bank.
 */
export function channelDistanceM(n: Vec3): number {
  const len = Math.sqrt(n[0] * n[0] + n[1] * n[1] + n[2] * n[2]) || 1;
  const px = n[0] / len, py = n[1] / len, pz = n[2] / len;
  let best = Infinity;
  for (const s of segments()) {
    const mx = px - s.mid[0], my = py - s.mid[1], mz = pz - s.mid[2];
    if (mx * mx + my * my + mz * mz > s.reach2) continue;
    const ax = px - s.a[0], ay = py - s.a[1], az = pz - s.a[2];
    let t = (ax * s.ab[0] + ay * s.ab[1] + az * s.ab[2]) / (s.abLen2 || 1);
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const dx = ax - s.ab[0] * t, dy = ay - s.ab[1] * t, dz = az - s.ab[2] * t;
    const d2 = dx * dx + dy * dy + dz * dz;
    if (d2 < best) best = d2;
  }
  return best === Infinity ? Infinity : Math.sqrt(best) * CHANNEL_PLANET_RADIUS_M;
}

/**
 * Continents value with the channels cut in: the channel profile (floor
 * in the middle, banks rising either side) where it is lower than `c`,
 * else `c` unchanged.
 */
export function carveChannels(n: Vec3, c: number): number {
  if (c <= CHANNEL_FLOOR_VALUE) return c;
  const d = channelDistanceM(n);
  if (d >= CHANNEL_BANK_HALF_M) return c;
  const profile =
    CHANNEL_FLOOR_VALUE +
    (CHANNEL_BANK_VALUE - CHANNEL_FLOOR_VALUE) * smoothstep(CHANNEL_CORE_HALF_M, CHANNEL_BANK_HALF_M, d);
  return profile < c ? profile : c;
}
