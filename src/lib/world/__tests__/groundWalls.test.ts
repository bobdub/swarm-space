/**
 * Holes dug into the ground of the Moon and the planets: whoever walks into one
 * goes down to its floor, its walls keep them there, and they can climb out.
 * bobdub ran straight over such a hole on the Moon and never reached the bottom.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { isCindraLava } from '@/lib/brain/cindraLava';
import { beginEarthFrame, endEarthFrame, setEarthPoseTime, type Vec3 } from '@/lib/brain/earth';
import { BODY_LIFT_M } from '@/lib/brain/footing';
import { UqrcPhysics, type Body } from '@/lib/brain/uqrcPhysics';
import { dirToScene, groundOver, groundToScene, landUnder, worldRadius, type LandWorldId } from '@/lib/brain/worldGround';
import { shapedWalls } from '../groundWalls';
import { landWorldOfBlock, normalToTangent, tangentDirection } from '../landGrid';
import { PLOT_CELL, tangentToCell } from '../landPlots';
import { _resetShapesForTest, fixedGround, naturalHeight, reshapeBlock } from '../terraform';

type Block = { cx: number; cz: number };
type Far = Exclude<LandWorldId, 'earth'>;
const WORLDS: Far[] = ['moon', 'cindra', 'verdane', 'nivara'];
const START = 5000;
const at = (c: Block, x = 0.5, z = 0.5): Vec3 => tangentDirection((c.cx + x) * PLOT_CELL, (c.cz + z) * PLOT_CELL);
const beside = (c: Block, x: number, z = 0): Block => ({ cx: c.cx + x, cz: c.cz + z });
const AROUND = [-2, -1, 0, 1, 2, 3].flatMap((x) => [-2, -1, 0, 1, 2].map((z) => [x, z] as const));

/** A block on nearly level ground that may be reshaped, as may those round it. */
function clearBlock(world: Far): Block {
  for (let y = 0.1; y < 0.6; y += 0.05) {
    for (let a = 0.3; a < 6; a += 0.05) {
      const s = Math.sqrt(1 - y * y);
      const t = normalToTangent([Math.cos(a) * s, y, Math.sin(a) * s], world);
      const c = tangentToCell(t.tx, t.tz);
      const all = AROUND.map(([x, z]) => beside(c, x, z));
      if (all.some((b) => fixedGround(b) || (world === 'cindra' && isCindraLava(at(b))))) continue;
      const heights = all.map(naturalHeight);
      if (Math.max(...heights) - Math.min(...heights) < 0.5) return c;
    }
  }
  throw new Error(`no level ground on ${world}`);
}
const dig = (c: Block, depth: number) => reshapeBlock(c, 'me', naturalHeight(c) - depth);

/** Somebody standing at one place of a world, who can be walked towards another. */
function walker(from: Vec3, world: Far) {
  let now = START;
  setEarthPoseTime(now); endEarthFrame();
  const physics = new UqrcPhysics();
  physics.setShapedWalls(shapedWalls);
  physics.addBody({
    id: 'me', kind: 'self', pos: [...groundToScene(from, world, BODY_LIFT_M)], vel: [0, 0, 0], mass: 1, trust: 1, meta: { attachedTo: 'earth-surface' },
  } as Body);
  const me = physics.getBody('me')!;
  const spot = () => {
    const { n, r } = landUnder(me.pos as Vec3, physics.placedAt('me'));
    const t = normalToTangent(n, world);
    return { n, block: tangentToCell(t.tx, t.tz), feet: r - BODY_LIFT_M - worldRadius(world) };
  };
  /** `push`: 0 stands still, 1 walks and 2 runs. */
  const go = (seconds: number, towards: Vec3 | null = null, push = 1) => {
    for (let i = 0; i < seconds * 60; i++) {
      if (towards) {
        const { n } = spot();
        const way = towards.map((v, k) => v - n[k]) as Vec3;
        const l = Math.hypot(...way) || 1;
        const pose = physics.placedAt('me');
        const forward = dirToScene(way.map((v) => v / l) as Vec3, world, pose);
        const up = dirToScene(n, world, pose);
        physics.setIntent('me', { fwd: push, right: 0, yaw: 0, basis: { forward, right: [0, 0, 0], up } } as never);
      } else physics.setIntent('me', { fwd: 0, right: 0, yaw: 0 } as never);
      setEarthPoseTime(now += 1 / 60); endEarthFrame(); beginEarthFrame();
      (physics as unknown as { tick(): void }).tick();
    }
    return spot();
  };
  return { physics, go, spot };
}
const key = (c: Block) => `${c.cx}:${c.cz}`;

afterEach(() => { _resetShapesForTest(); setEarthPoseTime(null); endEarthFrame(); });

describe.each(WORLDS)('a hole on %s', (world) => {
  it.each([[1, 1], [3, 1], [3, 2], [30, 1]])('%d m deep: walked into (push %d), its floor is reached and it lets go only by climbing out', (depth, push) => {
    const hole = clearBlock(world);
    dig(hole, depth);
    const floor = naturalHeight(hole) - depth;
    const w = walker(at(beside(hole, -2)), world);
    expect(w.physics.wallsRound('me')).toBeNull();
    const down = w.go(9, at(beside(hole, 3)), push);
    expect(key(down.block)).toBe(key(hole));
    expect(down.feet).toBeLessThan(floor + 0.35);
    expect(w.physics.wallsRound('me')).toBe('narrow');
    for (const [x, z] of [[-3, 0], [0, 3], [3, -3]]) {
      const still = w.go(1, at(beside(hole, x, z)), 2);
      expect(key(still.block)).toBe(key(hole));
      expect(still.feet).toBeLessThan(floor + 0.35);
    }
    expect(w.physics.climbOut('me', dirToScene([0, 1, 0], world, w.physics.placedAt('me')))).toBe(true);
    const out = w.go(1);
    expect(w.physics.wallsRound('me')).toBeNull();
    expect(key(out.block)).not.toBe(key(hole));
    expect(out.feet).toBeCloseTo(groundOver(out.n, world), 1);
    expect(out.feet).toBeGreaterThan(floor + depth - 0.5);
  });
});

describe('walls of reshaped land', () => {
  it('let you walk over a shallow dip, a raised block and down and up a stair', () => {
    const c = clearBlock('moon');
    dig(c, 0.5);
    dig(beside(c, 1), 1);
    dig(beside(c, 2), 1.5);
    const w = walker(at(beside(c, -1)), 'moon');
    expect(key(w.go(6, at(beside(c, 2)), 0.3).block)).toBe(key(beside(c, 2)));
    expect(key(w.go(6, at(beside(c, -2)), 0.3).block)).toBe(key(beside(c, -2)));
    _resetShapesForTest();
    reshapeBlock(c, 'me', naturalHeight(c) + 3);
    const over = walker(at(beside(c, -2)), 'moon');
    expect(key(over.go(5, at(beside(c, 2))).block)).toBe(key(beside(c, 2)));
    expect(over.physics.wallsRound('me')).toBeNull();
  });

  it('leave a wide pit open inside, and say so only beside the wall', () => {
    const c = clearBlock('moon');
    const wide = [-1, 0, 1].flatMap((x) => [-1, 0, 1].map((z) => beside(c, x, z)));
    for (const b of wide) dig(b, 4);
    const w = walker(at(c), 'moon');
    w.go(0.5);
    expect(w.physics.wallsRound('me')).toBeNull();
    const edge = w.go(3, at(beside(c, 3)));
    expect(key(edge.block)).toBe(key(beside(c, 1)));
    expect(w.physics.wallsRound('me')).toBe('wide');
    expect(w.physics.climbOut('me', dirToScene([0, 1, 0], 'moon', w.physics.placedAt('me')))).toBe(true);
    expect(wide.map(key)).not.toContain(key(w.go(0.5).block));
  });

  it('are crossed by a jump over the hole', () => {
    const c = clearBlock('moon');
    dig(c, 3);
    const w = walker(at(beside(c, -2)), 'moon');
    w.go(0.3, at(beside(c, 3)));
    expect(w.physics.jump('me')).toBe(true);
    const far = w.go(5.5, null);
    expect(key(far.block)).not.toBe(key(c));
    expect(landWorldOfBlock(far.block.cx)).toBe('moon');
  });
});
