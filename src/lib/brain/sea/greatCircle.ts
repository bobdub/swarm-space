/** Walking the globe by direction and distance. Vectors only, so whatever shapes the ground may use it. */
import { EARTH_RADIUS, type Vec3 } from '../earth';

function normalize(v: Vec3): Vec3 {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}

/** Point `arcM` metres along the great circle from `n` in tangent direction `t`. */
export function travel(n: Vec3, t: Vec3, arcM: number): Vec3 {
  const a = arcM / EARTH_RADIUS;
  const c = Math.cos(a);
  const s = Math.sin(a);
  return normalize([n[0] * c + t[0] * s, n[1] * c + t[1] * s, n[2] * c + t[2] * s]);
}

/** Unit tangent at `n` perpendicular to `t`, on its starboard side
 *  (right of a walker facing `t` with `n` up). */
export function starboardOf(n: Vec3, t: Vec3): Vec3 {
  // right = forward × up
  return normalize([
    t[1] * n[2] - t[2] * n[1],
    t[2] * n[0] - t[0] * n[2],
    t[0] * n[1] - t[1] * n[0],
  ]);
}
