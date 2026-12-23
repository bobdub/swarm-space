import { describe, expect, it } from 'vitest';
import type { Vec3 } from '@/lib/brain/earth';
import { CEILING, STERN_Z } from './shipLayout';
import { ROPE_M, inRopeReach, pushedOff, ropeOut, stepRope, type Rope } from './spacewalk';

const DT = 1 / 60;
const NIL: Vec3 = [0, 0, 0];
const drift = (r: Rope, seconds: number, push: Vec3 = NIL, each?: () => void) => {
  for (let i = 0; i < seconds / DT; i++) { expect(stepRope(r, push, false, DT)).toBe(false); each?.(); }
};

describe('out on the rope', () => {
  it('throws you clear of the door, and lets you drift to a stop', () => {
    const r = pushedOff();
    drift(r, 20);
    expect(r.at[2]).toBeGreaterThan(STERN_Z + 7);
    expect(ropeOut(r.at)).toBeLessThan(ROPE_M);
    expect(Math.hypot(...r.vel)).toBeLessThan(0.05);
  });

  it('never lets you past its end, through the stern or in among the tail feathers', () => {
    for (const push of [[0, 0, 1], [0, 1, 0], [1, 0, 0], [-1, -1, 0], [0, 0, -1], [0, 1, -1], [-0.6, 0.5, -0.6]] as Vec3[]) {
      const r = pushedOff();
      drift(r, 25, push, () => {
        expect(ropeOut(r.at)).toBeLessThan(ROPE_M + 1e-6);
        expect(inRopeReach(...r.at)).toBe(true);
        expect(r.at[2]).toBeGreaterThan(STERN_Z + 1);
        const [x, y, z] = r.at;
        expect(Math.abs(x) < 3.9 && z < STERN_Z + 6.5 && y > CEILING - 1.3 && y < CEILING + 1.3).toBe(false);
      });
    }
  });

  it('brings you to the door from anywhere when you hold it, in a few seconds, and not before', () => {
    for (const push of [[0, 0, 1], [0, 1, 0], [0, 1, -1], [1, -1, 0]] as Vec3[]) {
      const r = pushedOff();
      drift(r, 25, push);
      let t = 0;
      while (!stepRope(r, NIL, true, DT) && t < 30) t += DT;
      expect(t).toBeGreaterThan(0.5);
      expect(t).toBeLessThan(5);
    }
    // Let go half way and you stay out.
    const r = pushedOff();
    drift(r, 10, [0, 0, 1]);
    for (let i = 0; i < 60; i++) stepRope(r, NIL, true, DT);
    drift(r, 5);
  });
});
