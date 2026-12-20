import { describe, it, expect } from 'vitest';
import {
  buildMirrorScene,
  fresnelR0,
  mirrorReflectance,
  parity,
  reflectDir,
  schlick,
  siteToMirror,
  MIRROR_COMPOUND,
  MAX_CYLINDERS,
  type BarRoomLayout,
  type V3,
} from '../barMirror';
import { SHELL_DEFS, INNER_SYMBOLS } from '../elements';

const room: BarRoomLayout = {
  halfW: 12, halfD: 10, wallH: 4, wallT: 0.5, doorHalf: 1.4, doorH: 3.4,
  wallColor: '#aaaaaa', floorColor: '#336633', ceilingColor: '#999999',
  boxes: [{ min: [-5, 0, 7], max: [5, 1.1, 8], color: '#5a3a22' }],
  cylinders: Array.from({ length: 30 }, (_, i) => ({ r: -10 + i * 0.7, f: 6, radius: 0.35, height: 0.85, color: '#111111' })),
  lamps: [{ pos: [-6.6, 3.95, 5], color: '#ffd9a8', intensity: 1.5, range: 14, radius: 0.3 }],
};
const mirror: V3 = [3.9, 2.05, 9.72];

describe('barMirror optics', () => {
  it('soda-lime glass reflects about 4% head on', () => {
    expect(fresnelR0(1.52)).toBeCloseTo(0.0426, 3);
  });

  it('Schlick rises to total reflection at grazing incidence', () => {
    const r0 = fresnelR0(1.52);
    expect(schlick(1, r0)).toBeCloseTo(r0, 6);
    expect(schlick(0, r0)).toBeCloseTo(1, 6);
    expect(schlick(0.5, r0)).toBeGreaterThan(r0);
  });

  it('the laminate reflects most light head on and all of it at grazing', () => {
    expect(mirrorReflectance(1)).toBeGreaterThan(0.85);
    expect(mirrorReflectance(1)).toBeLessThan(0.95);
    expect(mirrorReflectance(0)).toBeCloseTo(1, 6);
  });

  it('parity is an involution that fixes the plane', () => {
    const n: V3 = [0, 0, -1];
    const x0: V3 = [0, 0, 0];
    const x: V3 = [1.2, -0.4, -3];
    expect(parity(x, x0, n)).toEqual([1.2, -0.4, 3]);
    expect(parity(parity(x, x0, n), x0, n)).toEqual(x);
    expect(parity([5, 2, 0], x0, n)).toEqual([5, 2, 0]);
  });

  it('tracing the reflected ray equals tracing toward the parity image', () => {
    const n: V3 = [0, 0, -1];
    const eye: V3 = [0.5, 0, -4];
    const hit: V3 = [0, 0.3, 0];
    const v: V3 = [hit[0] - eye[0], hit[1] - eye[1], hit[2] - eye[2]];
    const r = reflectDir(v, n);
    // The reflected ray from the hit point, run backwards, passes through the eye's image.
    const image = parity(eye, [0, 0, 0], n);
    const back: V3 = [hit[0] - r[0], hit[1] - r[1], hit[2] - r[2]];
    expect(back[0]).toBeCloseTo(image[0], 9);
    expect(back[1]).toBeCloseTo(image[1], 9);
    expect(back[2]).toBeCloseTo(image[2], 9);
  });
});

describe('mirror scene', () => {
  it('flips site right into the block frame (x = −right)', () => {
    const p = siteToMirror([4.9, 2.05, 9.72], mirror);
    expect(p[0]).toBeCloseTo(-1, 9);
    expect(p[1]).toBeCloseTo(0, 9);
    expect(p[2]).toBeCloseTo(0, 9);
  });

  it('puts the glass just inside the back wall, looking into the room', () => {
    const s = buildMirrorScene(room, mirror);
    expect(s.roomMax[2]).toBeCloseTo(0.03, 6);
    expect(s.roomMin[2]).toBeLessThan(-19);
    expect(s.roomMin[1]).toBeCloseTo(-2.05, 6);
    expect(s.roomMin[0]).toBeLessThan(s.roomMax[0]);
    for (let i = 0; i < s.boxMin.length; i++) {
      for (let k = 0; k < 3; k++) expect(s.boxMin[i][k]).toBeLessThanOrEqual(s.boxMax[i][k]);
    }
  });

  it('keeps the nearest props when the room has more than the shader holds', () => {
    const s = buildMirrorScene(room, mirror);
    expect(s.cyl.length).toBe(MAX_CYLINDERS);
    const dropped = room.cylinders
      .map((c) => Math.hypot(c.r - mirror[0], c.f - mirror[2]))
      .sort((a, b) => a - b)[MAX_CYLINDERS];
    for (const [x, z] of s.cyl) expect(Math.hypot(x, z)).toBeLessThanOrEqual(dropped + 1e-9);
  });

  it('the mirror compound is made of elements in the field', () => {
    const known = new Set([...SHELL_DEFS.flatMap((d) => d.symbols), ...INNER_SYMBOLS]);
    for (const { symbol } of MIRROR_COMPOUND.constituents) expect(known.has(symbol)).toBe(true);
    expect(MIRROR_COMPOUND.color).toMatch(/^#[0-9a-f]{6}$/);
  });
});
