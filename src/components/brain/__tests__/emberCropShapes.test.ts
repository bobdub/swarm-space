import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { CROP_BACK_M, CROP_FAR_M, CROP_NEAR_M, CROP_PATCH_M, cropDetail, cropPatches } from '@/lib/brain/emberIsle/cropPatches';
import { emberCrops, type CropKind } from '@/lib/brain/emberIsle/emberCrops';
import { CROP_SHAPES } from '../emberCropShapes';
import { mergeParts } from '../emberIsleProps';

const KINDS = Object.keys(CROP_SHAPES) as CropKind[];
const triangles = (g: THREE.BufferGeometry) => g.getAttribute('position').count / 3;

describe("the fields of Ember's Brew", () => {
  it('puts every plant in exactly one patch, and keeps patches small', () => {
    for (const kind of KINDS) {
      const crops = emberCrops()[kind], patches = cropPatches(crops);
      expect(patches.flat().sort((a, b) => a - b)).toEqual(crops.map((_, i) => i));
      for (const which of patches) for (const axis of ['x', 'z'] as const) {
        const at = which.map((i) => crops[i][axis]);
        expect(Math.max(...at) - Math.min(...at)).toBeLessThanOrEqual(CROP_PATCH_M);
      }
    }
  });

  it('draws a plant more plainly with distance, without flickering at the line', () => {
    expect([0, CROP_NEAR_M + 1, CROP_FAR_M + 1].map((m) => cropDetail(m, 0))).toEqual([0, 1, 2]);
    expect(cropDetail(CROP_NEAR_M - 1, 1)).toBe(1);
    expect(cropDetail(CROP_NEAR_M - 1, 0)).toBe(0);
    expect(cropDetail(CROP_NEAR_M - CROP_BACK_M - 0.1, 1)).toBe(0);
    expect(cropDetail(CROP_FAR_M - 1, 2)).toBe(2);
    expect(cropDetail(CROP_FAR_M - CROP_BACK_M - 0.1, 2)).toBe(1);
    expect(cropDetail(0, 2)).toBe(0);
  });

  it('keeps each plant as big as it is near by, in fewer triangles', () => {
    for (const kind of KINDS) {
      const shapes = CROP_SHAPES[kind].map((parts) => mergeParts(parts()));
      const size = (g: THREE.BufferGeometry) => { g.computeBoundingBox(); return g.boundingBox!.getSize(new THREE.Vector3()); };
      shapes.slice(1).forEach((g, i) => {
        expect(triangles(g), `${kind} ${i + 1}`).toBeLessThan(0.85 * triangles(shapes[i]));
        const [now, near] = [size(g), size(shapes[0])];
        for (const axis of ['x', 'y', 'z'] as const) expect(Math.abs(now[axis] - near[axis]), `${kind} ${i + 1} ${axis}`).toBeLessThan(0.12);
      });
    }
  });
});
