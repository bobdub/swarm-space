import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { bindWaterReflection } from '@/components/brain/sea/waterReflectionBinding';
import {
  SEA_WATER,
  WATER_REFLECTION_GLSL,
  mediumR0,
  surfaceReflectance,
} from '../waterReflection';

describe('water as a reflecting medium', () => {
  it('reflects about 2% head-on and nearly everything at a grazing angle', () => {
    expect(mediumR0(SEA_WATER)).toBeGreaterThan(0.019);
    expect(mediumR0(SEA_WATER)).toBeLessThan(0.023);
    expect(surfaceReflectance(1)).toBeCloseTo(mediumR0(SEA_WATER), 6);
    expect(surfaceReflectance(0.02)).toBeGreaterThan(0.85);
    // Monotonic: the shallower the look, the more mirror.
    let last = 0;
    for (let c = 1; c >= 0; c -= 0.1) { const r = surfaceReflectance(c); expect(r).toBeGreaterThanOrEqual(last); last = r; }
  });

  it('another liquid is only another descriptor', () => {
    const oil = { id: 'oil', formula: 'CₙH₂ₙ₊₂', ior: 1.47, tint: [1, 1, 1] as const };
    expect(surfaceReflectance(1, oil)).toBeGreaterThan(surfaceReflectance(1));
  });
});

describe('binding to the sea shader', () => {
  it('patches the stock Phong shader in both stages', () => {
    const { patch, uniforms } = bindWaterReflection();
    const shader = {
      uniforms: {},
      vertexShader: THREE.ShaderLib.phong.vertexShader,
      fragmentShader: THREE.ShaderLib.phong.fragmentShader,
    };
    patch(shader);
    expect(shader.vertexShader).toContain('vWrPos = transformed;');
    expect(shader.fragmentShader).toContain('waterReflection(vWrPos, seaLocalNormal, seaTrueNormal, vSeaDist)');
    expect(shader.fragmentShader).toContain(WATER_REFLECTION_GLSL);
    expect(uniforms.uWrR0.value).toBeCloseTo(mediumR0(SEA_WATER), 9);
  });

  it('weights the reflection by Fresnel only after the fog', () => {
    const { patch } = bindWaterReflection();
    const shader = {
      uniforms: {},
      vertexShader: THREE.ShaderLib.phong.vertexShader,
      fragmentShader: THREE.ShaderLib.phong.fragmentShader,
    };
    patch(shader);
    const weighted = shader.fragmentShader.indexOf('gl_FragColor.rgb * wr.a');
    expect(weighted).toBeGreaterThan(shader.fragmentShader.indexOf('#include <fog_fragment>'));
    expect(shader.fragmentShader).toContain('#include <fog_fragment>');
  });

  it('lists no scene objects: the water knows only light and its own surface', () => {
    const { uniforms } = bindWaterReflection();
    expect(Object.keys(uniforms).sort()).toEqual(
      ['uWmColor', 'uWmDepth', 'uWmExposure', 'uWmEye', 'uWmHorizon', 'uWmInverse', 'uWmLevel', 'uWmMatrix', 'uWmOn',
        'uWrAir', 'uWrCam', 'uWrDaylight', 'uWrR0', 'uWrSkyTint', 'uWrSun', 'uWrTint', 'uWrTwilight'],
    );
    expect(WATER_REFLECTION_GLSL).not.toMatch(/Box|Ellipsoid|uWrCenter|uWrCount/);
  });
});
