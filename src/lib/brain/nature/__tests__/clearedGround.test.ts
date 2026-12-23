import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getEarthLocalSiteFrame, type Vec3 } from '../../earth';
import { getBuilderBlockEngine } from '../../builderBlockEngine';
import { normalToSite, siteToNormal } from '@/lib/world/structureFrame';
import { registerClearedGround } from '../clearedGround';
import { seedDefaultBiome } from '../natureSeed';
import { HIVE_BODY_ID, syncNatureWorld } from '../natureWorld';
import { _resetWildLandForTest, clearWildLand, syncWildLand, wildPatch } from '../wildLand';

const A = 'cleared-village';
const box = (centre: Vec3, half: number) => registerClearedGround((n, m) => {
  const at = normalToSite(getFrame(centre), n);
  return !!at && Math.abs(at.r) < half + m && Math.abs(at.f) < half + m;
});
const getFrame = (n: Vec3) => {
  const ref: Vec3 = Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const c = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const r0 = c(ref, n); const l = Math.hypot(...r0);
  const right: Vec3 = [r0[0] / l, r0[1] / l, r0[2] / l];
  return { normal: n, right, forward: c(n, right) };
};
let off: (() => void) | null = null;
beforeEach(() => { localStorage.clear(); _resetWildLandForTest(); });
afterEach(() => { off?.(); off = null; clearWildLand(); });

describe('nothing grows through a building', () => {
  it('takes a wild tree out of its footprint and brings it back', () => {
    let i = 0;
    while (!wildPatch(i)?.pieces.some((p) => p.kind === 'tree')) i++;
    const patch = wildPatch(i)!;
    const tree = patch.pieces.find((p) => p.kind === 'tree')!;
    const id = `tree:${tree.id}`;
    const engine = getBuilderBlockEngine();
    syncWildLand(patch.normal);
    expect(engine.getBlock(id)).toBeDefined();
    off = box(siteToNormal(patch, tree.x, tree.z), 3);
    syncWildLand(patch.normal);
    expect(engine.getBlock(id)).toBeUndefined();
    expect(engine.listBlocks((b) => b.anchorPeerId === patch.anchorId).length).toBeGreaterThan(0);
    off(); off = null;
    syncWildLand(patch.normal);
    expect(engine.getBlock(id)).toBeDefined();
  });

  it("clears the village meadow too, but never the bees' tree", () => {
    const engine = getBuilderBlockEngine();
    seedDefaultBiome(A);
    syncNatureWorld(A);
    const kinds = ['tree', 'stone', 'flower', 'grass'];
    const all = () => engine.listBlocks((b) => b.anchorPeerId === A && kinds.includes(b.kind));
    const before = all().length;
    const hiveTree = engine.getBlock(HIVE_BODY_ID)!.meta!.treeId as string;
    off = box(getEarthLocalSiteFrame(A).normal, 200);
    syncNatureWorld(A);
    expect(before).toBeGreaterThan(5);
    expect(all().map((b) => b.bodyId)).toEqual([hiveTree]);
    off(); off = null;
    syncNatureWorld(A);
    expect(all().filter((b) => b.kind === 'tree').length).toBeGreaterThan(1);
  });
});
