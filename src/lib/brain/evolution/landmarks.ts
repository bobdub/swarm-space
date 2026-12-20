/**
 * Known life as landmark basins.
 *
 * The life already in the world (trees, flowers, fruit, fish, sharks,
 * bees, hens and their eggs) is a set of fixed points in morphospace.
 * They describe resemblance only: nothing here pulls a genome toward a
 * landmark, decides fitness or becomes anyone's ancestor.
 */
import { AXES, BASIN_RADIUS } from './constants';

export interface Landmark {
  key: string;
  name: string;
  /** (locomotion, trophic, rigidity, hydrology, symbiosis, mass) */
  coord: readonly number[];
}

export const LANDMARKS: readonly Landmark[] = [
  { key: 'tree', name: 'Tree', coord: [0.0, 1.0, 0.9, 0.35, 0.6, 0.95] },
  { key: 'flower', name: 'Flower', coord: [0.0, 0.95, 0.35, 0.4, 0.95, 0.15] },
  { key: 'fruit', name: 'Fruit', coord: [0.0, 0.2, 0.15, 0.85, 0.9, 0.1] },
  { key: 'fish', name: 'Fish', coord: [0.8, 0.45, 0.45, 1.0, 0.3, 0.35] },
  { key: 'shark', name: 'Shark', coord: [0.95, 0.05, 0.7, 1.0, 0.1, 0.85] },
  { key: 'bee', name: 'Bee', coord: [0.75, 0.6, 0.55, 0.2, 0.98, 0.05] },
  { key: 'chicken', name: 'Chicken', coord: [0.45, 0.5, 0.6, 0.25, 0.5, 0.4] },
  { key: 'egg', name: 'Chicken egg', coord: [0.0, 0.0, 0.8, 0.7, 0.7, 0.08] },
  { key: 'dragon', name: 'Dragon', coord: [0.95, 0.1, 0.9, 0.15, 0.05, 0.98] },
];

/** Axis weights of the distance d_k = ‖p − P_k‖_W. */
export const AXIS_WEIGHTS: readonly number[] = [1, 1, 0.8, 0.8, 0.8, 1];
const WEIGHT_SUM = AXIS_WEIGHTS.reduce((a, b) => a + b, 0);

export function landmarkDistance(p: ArrayLike<number>, coord: ArrayLike<number>, off = 0): number {
  let s = 0;
  for (let i = 0; i < AXES; i++) {
    const d = p[off + i] - coord[i];
    s += AXIS_WEIGHTS[i] * d * d;
  }
  return Math.sqrt(s / WEIGHT_SUM);
}

export interface Resemblance {
  nearest: Landmark;
  distance: number;
  /** True when the phenotype lies outside every landmark basin. */
  novel: boolean;
}

export function classify(p: ArrayLike<number>, off = 0): Resemblance {
  let nearest = LANDMARKS[0];
  let best = Infinity;
  for (const l of LANDMARKS) {
    const d = landmarkDistance(p, l.coord, off);
    if (d < best) { best = d; nearest = l; }
  }
  return { nearest, distance: best, novel: best > BASIN_RADIUS };
}
