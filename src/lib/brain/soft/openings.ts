import type * as THREE from 'three';
import { EMBER_GRID, STEP_M } from '@/lib/brain/emberIsle/emberWater';
import { emberMetres } from '@/lib/brain/emberIsle/emberIslePlan';

type Uniforms = Record<string, { value: unknown }>;

/**
 * Where the planet's own surface is cut open, by the same numbers its shader discards by (EarthBody.tsx): the crater, the
 * village pond, the lake and rivers of Ember's Brew and dug pits. Physics lets people down there, so the drawing must too.
 */
export class Openings {
  /** Round openings: a direction and how far from it (as a share of the radius), four numbers each. */
  private round: number[] = [];
  private mask: ArrayLike<number> | null = null;
  /** For each triangle: 0 not looked at yet, 1 none of Ember's water, 2 some. Neither ever moves. */
  private wet = new Uint8Array(0);

  /** Once a picture, because pits are dug and only the nearest are listed. */
  read(u: Uniforms, triangles: number) {
    if (this.wet.length !== triangles) this.wet = new Uint8Array(triangles);
    const R = u.uEarthR.value as number;
    this.round.length = 0;
    const crater = u.uVolcCenter?.value as THREE.Vector3 | undefined;
    if (crater && u.uCraterHoleCos) this.round.push(crater.x, crater.y, crater.z, Math.sqrt(2 - 2 * (u.uCraterHoleCos.value as number)));
    const listed = [u.uPondHole?.value, ...((u.uPitHoles?.value as unknown[]) ?? [])] as (THREE.Vector4 | undefined)[];
    for (const h of listed) if (h && h.w > 0) this.round.push(h.x, h.y, h.z, h.w / R);
    this.mask = ((u.uEmberMask?.value as THREE.DataTexture | undefined)?.image?.data as ArrayLike<number> | undefined) ?? null;
  }

  /** Could triangle `t`, with corners at these places in `points`, have an opening in it? */
  touches(t: number, points: Float32Array, ia: number, ib: number, ic: number): boolean {
    let x = points[ia] + points[ib] + points[ic], y = points[ia + 1] + points[ib + 1] + points[ic + 1], z = points[ia + 2] + points[ib + 2] + points[ic + 2];
    const l = Math.hypot(x, y, z) || 1;
    x /= l; y /= l; z /= l;
    let reach = 0;
    for (const i of [ia, ib, ic]) {
      const k = Math.hypot(points[i], points[i + 1], points[i + 2]) || 1;
      reach = Math.max(reach, Math.hypot(points[i] / k - x, points[i + 1] / k - y, points[i + 2] / k - z));
    }
    const { round } = this;
    for (let i = 0; i < round.length; i += 4) {
      if (Math.hypot(round[i] - x, round[i + 1] - y, round[i + 2] - z) < round[i + 3] + reach) return true;
    }
    if (!this.mask) return false;
    if (this.wet[t] === 0) this.wet[t] = this.anyWater(points, ia, ib, ic) ? 2 : 1;
    return this.wet[t] === 2;
  }

  private anyWater(points: Float32Array, ...corners: number[]): boolean {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const i of corners) {
      const l = Math.hypot(points[i], points[i + 1], points[i + 2]) || 1;
      const m = emberMetres([points[i] / l, points[i + 1] / l, points[i + 2] / l]);
      if (!m) return false;
      const x = square(m[0]), y = square(m[1]);
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
    x0 = Math.max(x0 - 1, 0); y0 = Math.max(y0 - 1, 0); x1 = Math.min(x1 + 1, EMBER_GRID - 1); y1 = Math.min(y1 + 1, EMBER_GRID - 1);
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (this.mask![y * EMBER_GRID + x] > HALF) return true;
    return false;
  }

  /** Is the ground open at this place in the Earth's own space? */
  readonly at = (px: number, py: number, pz: number): boolean => {
    const l = Math.hypot(px, py, pz) || 1, x = px / l, y = py / l, z = pz / l;
    const { round, mask } = this;
    for (let i = 0; i < round.length; i += 4) {
      const dx = round[i] - x, dy = round[i + 1] - y, dz = round[i + 2] - z;
      if (dx * dx + dy * dy + dz * dz < round[i + 3] * round[i + 3]) return true;
    }
    const m = mask && emberMetres([x, y, z]);
    if (!m) return false;
    const col = square(m[0]), row = square(m[1]);
    return col >= 0 && row >= 0 && col < EMBER_GRID && row < EMBER_GRID && mask![row * EMBER_GRID + col] > HALF;
  };
}

/** The mask is cut where it is more than half full, in bytes. */
const HALF = 127;
/** The square of the island's grid that holds this many metres from its middle, as the shader's lookup finds it. */
const square = (m: number) => Math.floor(m / STEP_M + (EMBER_GRID - 1) / 2 + 0.5);
