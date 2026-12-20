/**
 * Deterministic operators of the evolutionary kernel.
 *
 * Only +, −, ×, ÷, Math.sqrt, Math.floor, Math.abs, min/max and Math.imul
 * are used: these are exact in IEEE-754, so every browser computes the
 * same genomes. Never add Math.sin/exp/pow/log/tanh, Math.random or a
 * clock read here.
 */
import {
  CURVATURE_PERIOD, EPOCH_TICKS, GENOME_LENGTH, SIGMA_BASE, SIGMA_MAX, SPIKE_GAIN, SPIKE_THRESHOLD,
  UQRC_DRIFT, UQRC_NU, UQRC_REACT,
} from './constants';

export function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/** 32-bit integer mix of up to four integers. */
export function hash32(a: number, b = 0, c = 0, d = 0): number {
  let h = 0x9e3779b9 ^ Math.imul(a | 0, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) ^ Math.imul(b | 0, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 13), 0x297a2d39) ^ Math.imul(c | 0, 0x27d4eb2f);
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b) ^ Math.imul(d | 0, 0x165667b1);
  h = Math.imul(h ^ (h >>> 15), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

/** Uniform in [0, 1) from a hash. */
export function u01(h: number): number {
  return (h >>> 0) / 4294967296;
}

/** Bounded bell-shaped noise in (−3.47, 3.47), unit variance (sum of four uniforms). */
export function noise(h: number): number {
  const s = u01(hash32(h, 1)) + u01(hash32(h, 2)) + u01(hash32(h, 3)) + u01(hash32(h, 4));
  return (s - 2) * 1.7320508075688772;
}

/**
 * Curvature of a nursery's manifold at an epoch (and tick): smooth value
 * noise on the epoch line, in [0, 1]. A pure function of the shared seed
 * and epoch, so every device sees the same excursions. It is the UQRC
 * curvature form, not a reading of the live Brain field, which differs
 * between devices.
 */
export function curvatureAt(seed: number, epoch: number, tick = 0): number {
  const x = (epoch + tick / EPOCH_TICKS) / CURVATURE_PERIOD;
  const i = Math.floor(x);
  const f = x - i;
  const s = f * f * (3 - 2 * f);
  const a = u01(hash32(seed, i, 0x51));
  const b = u01(hash32(seed, i + 1, 0x51));
  return a + (b - a) * s;
}

/** How far curvature is into an excursion, in [0, 1]. */
export function excursion(curvature: number): number {
  const e = (curvature - SPIKE_THRESHOLD) / (1 - SPIKE_THRESHOLD);
  return e < 0 ? 0 : e > 1 ? 1 : e;
}

/** Mutation scale: quiet drift, punctuated by curvature excursions. Bounded. */
export function sigmaFor(curvature: number, mutability: number): number {
  const e = excursion(curvature);
  const s = SIGMA_BASE * (0.5 + mutability) * (1 + SPIKE_GAIN * e * e);
  return s > SIGMA_MAX ? SIGMA_MAX : s;
}

/** Largest change one mutation can make to one gene at scale `sigma`. */
export function maxMutationStep(sigma: number): number {
  return sigma * (3.4642 + 2 * UQRC_NU + UQRC_DRIFT + UQRC_REACT * 0.1);
}

/**
 * The UQRC mutation operator on the gene ring:
 *   g' = clamp(g + σ·(ξ + ν·Δg + 𝒟g + ℛ(g)))
 * with Δ the ring Laplacian (diffusion), 𝒟 the forward difference (drift),
 * ℛ a bistable reaction and ξ bounded noise from the seed. Every term is
 * scaled by σ, so the step is bounded by `maxMutationStep(sigma)`.
 */
export function mutateGenome(
  src: Float64Array, srcOff: number, dst: Float64Array, dstOff: number, sigma: number, seed: number,
): void {
  const G = GENOME_LENGTH;
  for (let i = 0; i < G; i++) {
    const g = src[srcOff + i];
    const prev = src[srcOff + (i === 0 ? G - 1 : i - 1)];
    const next = src[srcOff + (i === G - 1 ? 0 : i + 1)];
    const lap = prev - 2 * g + next;
    const drift = next - g;
    const react = g * (1 - g) * (2 * g - 1);
    const xi = noise(hash32(seed, i, 0x6e));
    dst[dstOff + i] = clamp01(g + sigma * (xi + UQRC_NU * lap + UQRC_DRIFT * drift + UQRC_REACT * react));
  }
}

/** Root-mean-square distance between two genomes. */
export function genomeDistance(a: Float64Array, aOff: number, b: Float64Array, bOff: number): number {
  let s = 0;
  for (let i = 0; i < GENOME_LENGTH; i++) {
    const d = a[aOff + i] - b[bOff + i];
    s += d * d;
  }
  return Math.sqrt(s / GENOME_LENGTH);
}

/** Stable hash of a genome, quantised to 1/256 so tiny float noise cannot change it. */
export function genomeHash(g: Float64Array, off = 0): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < GENOME_LENGTH; i++) h = hash32(h, Math.floor(g[off + i] * 256), i);
  return h;
}
