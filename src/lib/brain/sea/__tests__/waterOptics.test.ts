import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { submerge } from '@/components/brain/sea/underwaterBinding';
import { attenuationDepth, deepReflectance, refractedPath, transmittance } from '../waterOptics';

describe('light inside the water', () => {
  it('loses red within metres and carries blue for tens of metres', () => {
    const [r, g, b] = attenuationDepth();
    expect(r).toBeLessThan(4);
    expect(g).toBeGreaterThan(10);
    expect(b).toBeGreaterThan(50);
    expect(transmittance(0)).toEqual([1, 1, 1]);
  });
  it('is blue because of what it absorbs and scatters', () => {
    const [r, g, b] = deepReflectance();
    expect(b).toBeGreaterThan(g * 5);
    expect(g).toBeGreaterThan(r);
    expect(b).toBeLessThan(0.1);
  });
  it('bends a slanting ray toward the vertical', () => {
    expect(refractedPath(2, 1)).toBeCloseTo(2);
    // Even a grazing ray crosses at most n/sqrt(n²-1) times the depth.
    expect(refractedPath(2, 0)).toBeCloseTo((2 * 1.34) / Math.sqrt(1.34 ** 2 - 1));
  });
});

describe('a body under water', () => {
  it('keeps its own shader patch, joins once and gets its own program', () => {
    const mat = new THREE.MeshStandardMaterial();
    let own = 0;
    mat.onBeforeCompile = () => { own++; };
    const before = mat.customProgramCacheKey();
    submerge(mat);
    submerge(mat);
    const s = { uniforms: {}, ...THREE.ShaderLib.standard } as unknown as Parameters<typeof mat.onBeforeCompile>[0];
    const shader = { ...s, uniforms: {} };
    mat.onBeforeCompile(shader, null as unknown as THREE.WebGLRenderer);
    expect(own).toBe(1);
    expect(shader.fragmentShader.match(/float uwDepth\(/g)).toHaveLength(1);
    expect(shader.vertexShader).toContain('vUwPos =');
    expect(mat.customProgramCacheKey()).not.toBe(before);
  });
});
