import { describe, expect, it } from 'vitest';
import { EARTH_RADIUS } from '../../earth';
import {
  CHORD_NEAR_M,
  MIRROR_PAUSE_S,
  MIRROR_STRAIN_S,
  MirrorBudget,
  lightFromDisplay,
  mirrorHeightFade,
  mirrorWanted,
  seaBearings,
  seaChordPlane,
  seaHorizonM,
  seaInView,
  type V3,
} from '../waterMirror';

/** three.js ACESFilmicToneMapping + sRGB, as the Canvas shows light. */
function display(light: V3, exposure = 1): V3 {
  const mul = (m: number[][], v: number[]) => m.map((r) => r[0] * v[0] + r[1] * v[1] + r[2] * v[2]);
  const inM = [[0.59719, 0.35458, 0.04823], [0.076, 0.90834, 0.01566], [0.0284, 0.13383, 0.83777]];
  const outM = [[1.60475, -0.53108, -0.07367], [-0.10208, 1.10813, -0.00605], [-0.00327, -0.07276, 1.07602]];
  const fit = mul(inM, light.map((c) => (c * exposure) / 0.6))
    .map((v) => (v * (v + 0.0245786) - 0.000090537) / (v * (0.983729 * v + 0.432951) + 0.238081));
  return mul(outM, fit).map((c) => {
    const x = Math.max(0, Math.min(1, c));
    return x <= 0.0031308 ? x * 12.92 : 1.055 * x ** (1 / 2.4) - 0.055;
  }) as V3;
}

describe('sea geometry', () => {
  it('puts the horizon near 74 m for a standing eye', () => {
    expect(seaHorizonM(1.6)).toBeGreaterThan(72);
    expect(seaHorizonM(1.6)).toBeLessThan(76);
    expect(seaHorizonM(0)).toBe(0);
  });

  it('clips along a chord that touches the sea near and at the horizon', () => {
    const { slope, lift } = seaChordPlane(1.6);
    const sea = (d: number) => -(d * d) / (2 * EARTH_RADIUS);
    const cut = (d: number) => lift - slope * d;
    const far = seaHorizonM(1.6);
    expect(cut(CHORD_NEAR_M)).toBeCloseTo(sea(CHORD_NEAR_M), 6);
    expect(cut(far)).toBeCloseTo(sea(far), 6);
    // Between them it only dips a little under water, never above it.
    for (let d = CHORD_NEAR_M; d <= far; d += 4) {
      expect(cut(d)).toBeLessThanOrEqual(sea(d) + 1e-9);
      expect(sea(d) - cut(d)).toBeLessThan(0.45);
    }
  });
});

describe('when the mirror runs', () => {
  const near = { eyeHeight: 1.6, seaInSight: true, paused: false };
  it('needs the sea in sight, an eye just above it, and room in the frame', () => {
    expect(mirrorWanted(near)).toBe(true);
    expect(mirrorWanted({ ...near, seaInSight: false })).toBe(false); // underground, indoors, facing away
    expect(mirrorWanted({ ...near, eyeHeight: -2 })).toBe(false); // under water
    expect(mirrorWanted({ ...near, eyeHeight: 900 })).toBe(false); // from orbit
    expect(mirrorWanted({ ...near, paused: true })).toBe(false);
    expect(mirrorHeightFade(1.6)).toBe(1);
  });

  it('finds open water by the lie of the land', () => {
    const n: V3 = [0, 1, 0], ahead: V3 = [0, 0, 1], right: V3 = [1, 0, 0];
    const see = (eye: number, ground: (z: number) => number) =>
      seaBearings(n, ahead, right, eye, (p) => ground(p[2] * EARTH_RADIUS));
    // A beach: land behind, water from 10 m ahead.
    const beach = (z: number) => (z > 10 ? -1 : 0.4);
    const seen = see(2, beach);
    expect(seen).toContain(0);
    expect(seen).not.toContain(Math.PI);
    expect(seaInView(seen, 0, 0, 0.5, 0.8)).toBe(true);
    expect(seaInView(seen, Math.PI, 0, 0.5, 0.8)).toBe(false); // facing inland
    expect(seaInView(seen, 0, 1.2, 0.5, 0.8)).toBe(false); // looking up at the stars
    // The same water behind a dune, under the ground, and afloat.
    expect(see(2, (z) => (z > 40 ? -1 : z > 8 ? 6 : 0.4))).toEqual([]);
    expect(see(-5, beach)).toEqual([]);
    expect(see(0.3, () => -8)).toHaveLength(24);
  });

  it('starts at half resolution, drops once under pressure and stays there', () => {
    const b = new MirrorBudget();
    expect([b.scale, b.every]).toEqual([0.5, 1]);
    b.step(0.016, 'stressed', true);
    expect([b.scale, b.every]).toEqual([0.25, 2]);
    b.step(60, 'calm', true);
    expect(b.scale).toBe(0.25);
  });

  it('pauses under lasting strain, then waits twice as long each time', () => {
    const b = new MirrorBudget(true);
    b.step(MIRROR_STRAIN_S * 2, 'strained', false); // a slow load is not the mirror's doing
    expect(b.paused).toBe(false);
    b.step(MIRROR_STRAIN_S, 'strained', true);
    expect(b.paused).toBe(true);
    b.step(MIRROR_PAUSE_S, 'calm', false);
    expect(b.paused).toBe(false);
    b.step(MIRROR_STRAIN_S, 'strained', true);
    b.step(MIRROR_PAUSE_S, 'calm', false);
    expect(b.paused).toBe(true);
    b.step(MIRROR_PAUSE_S, 'strained', false); // still struggling: hold on
    expect(b.paused).toBe(true);
    b.step(1, 'calm', false);
    expect(b.paused).toBe(false);
  });
});

describe('display colour back to light', () => {
  it('undoes what the Canvas does to light', () => {
    for (const light of [[0.02, 0.05, 0.1], [0.2, 0.18, 0.15], [0.6, 0.5, 0.4], [1.2, 1.1, 1]] as V3[]) {
      for (const exposure of [1, 1.4]) {
        lightFromDisplay(display(light, exposure), exposure)
          .forEach((v, i) => expect(v).toBeCloseTo(light[i], 3));
      }
    }
  });
  it('stays finite at black and white', () => {
    for (const c of [0, 1]) lightFromDisplay([c, c, c]).forEach((v) => expect(Number.isFinite(v)).toBe(true));
  });
});
