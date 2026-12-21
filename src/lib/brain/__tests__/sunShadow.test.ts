import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { HORIZON_M } from '../horizonFade';
import {
  SUN_SHADOW_HALF_M,
  SUN_SHADOW_MAX_CASTER_RADIUS_M,
  SUN_SHADOW_STRAIN_LATCH_S,
  StrainLatch,
  shadowRoleFor,
  sunShadowActive,
  type ShadowSubject,
} from '../sunShadow';
import { markSunShadows } from '@/components/brain/sunShadowBinding';

const solid: ShadowSubject = {
  materialTypes: ['MeshStandardMaterial'], seeThrough: false, radius: 3, instanced: false, optedOut: false,
};

describe('who stands in the Sun', () => {
  it('a solid lit body blocks the ray and shows its absence', () => {
    expect(shadowRoleFor(solid)).toEqual({ cast: true, receive: true });
  });
  it('water shows a shadow but blocks nothing', () => {
    expect(shadowRoleFor({ ...solid, materialTypes: ['MeshPhongMaterial'], seeThrough: true, radius: 1700 }))
      .toEqual({ cast: false, receive: true });
  });
  it('sources and hand-shaded surfaces keep their own rule', () => {
    expect(shadowRoleFor({ ...solid, materialTypes: ['MeshBasicMaterial'] })).toEqual({ cast: false, receive: false });
    expect(shadowRoleFor({ ...solid, materialTypes: ['ShaderMaterial'] })).toEqual({ cast: false, receive: false });
  });
  it('scenery wider than a body, swarms and opt-outs do not block', () => {
    expect(shadowRoleFor({ ...solid, radius: SUN_SHADOW_MAX_CASTER_RADIUS_M + 1 }).cast).toBe(false);
    expect(shadowRoleFor({ ...solid, instanced: true }).cast).toBe(false);
    expect(shadowRoleFor({ ...solid, optedOut: true })).toEqual({ cast: false, receive: false });
  });
  it('marks real meshes once and keeps a role already granted', () => {
    const root = new THREE.Group();
    const box = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial());
    const sea = new THREE.Mesh(new THREE.SphereGeometry(1700), new THREE.MeshPhongMaterial({ transparent: true, opacity: 0.6 }));
    const glow = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());
    glow.castShadow = true;
    root.add(box, sea, glow);
    expect(markSunShadows(root)).toBe(3);
    expect([box.castShadow, box.receiveShadow]).toEqual([true, true]);
    expect([sea.castShadow, sea.receiveShadow]).toEqual([false, true]);
    expect([glow.castShadow, glow.receiveShadow]).toEqual([true, false]);
    expect(markSunShadows(root)).toBe(0);
  });
});

describe('when the rays are traced', () => {
  it('only while the ray carries light, inside the air, on a device that is coping', () => {
    expect(sunShadowActive({ light: 2.2, spaceMix: 0, resting: false })).toBe(true);
    expect(sunShadowActive({ light: 0, spaceMix: 0, resting: false })).toBe(false);
    // Moonlight is a ray too: a full Moon traces shadows at night.
    expect(sunShadowActive({ light: 0.3, spaceMix: 0, resting: false })).toBe(true);
    expect(sunShadowActive({ light: 2.2, spaceMix: 1, resting: false })).toBe(false);
    expect(sunShadowActive({ light: 2.2, spaceMix: 0, resting: true })).toBe(false);
  });
  it('the traced box stays inside the horizon', () => {
    expect(SUN_SHADOW_HALF_M).toBeLessThan(HORIZON_M);
  });
  it('rests for the session only after unbroken strain', () => {
    const latch = new StrainLatch();
    expect(latch.step(SUN_SHADOW_STRAIN_LATCH_S - 1, true)).toBe(false);
    expect(latch.step(1, false)).toBe(false);
    expect(latch.step(SUN_SHADOW_STRAIN_LATCH_S - 1, true)).toBe(false);
    expect(latch.step(1, true)).toBe(true);
    expect(latch.step(100, false)).toBe(true);
  });
});
