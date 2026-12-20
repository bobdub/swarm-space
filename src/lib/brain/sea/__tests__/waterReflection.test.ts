import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { EARTH_RADIUS, type Vec3 } from '../../earth';
import { HORIZON_M } from '../../horizonFade';
import { reflectDir } from '../../barMirror';
import { bindWaterReflection } from '@/components/brain/sea/waterReflectionBinding';
import {
  MAX_REFLECTORS,
  REFLECTION_RANGE_M,
  REFLECTION_RANGE_STRESSED_M,
  SEA_WATER,
  WATER_REFLECTION_GLSL,
  boatReflectors,
  figureReflector,
  hitReflector,
  jettyReflectors,
  mediumR0,
  reflectionRangeFor,
  selectReflectors,
  surfaceReflectance,
  traceReflectors,
  type Reflector,
} from '../waterReflection';
import type { DockSite } from '../dockSite';

const UP: Vec3 = [0, 1, 0];
const NORTH: Vec3 = [0, 0, -1];
const at = (x: number, h: number, z: number): Vec3 => [x, EARTH_RADIUS + h, z];
const unit = (v: Vec3): Vec3 => { const l = Math.hypot(...v); return [v[0] / l, v[1] / l, v[2] / l]; };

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

describe('sight limit', () => {
  it('stays inside the horizon and shortens under pressure', () => {
    expect(REFLECTION_RANGE_M).toBe(35);
    expect(REFLECTION_RANGE_M).toBeLessThan(HORIZON_M);
    expect(reflectionRangeFor('calm')).toBe(35);
    expect(reflectionRangeFor('stressed')).toBe(REFLECTION_RANGE_STRESSED_M);
    expect(REFLECTION_RANGE_STRESSED_M).toBe(10);
    expect(reflectionRangeFor('strained')).toBe(0);
  });

  it('keeps only reflectors within range, nearest first, capped', () => {
    const eye = at(0, 1.6, 0);
    const far = figureReflector(at(0, 0.85, -60), [1, 1, 1]);
    const near = figureReflector(at(0, 0.85, -5), [1, 1, 1]);
    const mid = figureReflector(at(0, 0.85, -20), [1, 1, 1]);
    expect(selectReflectors([far, mid, near], eye, 35)).toEqual([near, mid]);
    expect(selectReflectors([far, mid, near], eye, 10)).toEqual([near]);
    expect(selectReflectors([far, mid, near], eye, 0)).toEqual([]);
    const crowd = Array.from({ length: 20 }, (_, i) => figureReflector(at(i, 0.85, -3), [1, 1, 1]));
    expect(selectReflectors(crowd, eye, 35)).toHaveLength(MAX_REFLECTORS);
  });
});

describe('tracing the reflected ray', () => {
  const boat = boatReflectors({ n: UP, heading: NORTH, waterline: 0, roll: 0, pitch: 0 });
  const [hull, mast] = boat;

  it('a boat is a hull at the waterline and a mast above the deck', () => {
    expect(hull.kind).toBe('ellipsoid');
    expect(hull.center[1]).toBeCloseTo(EARTH_RADIUS, 6);
    expect(mast.kind).toBe('box');
    expect(mast.center[1]).toBeGreaterThan(EARTH_RADIUS + 4);
    // Bow along the heading: the long axis lies north-south.
    expect(Math.abs(hull.basis[2][2])).toBeCloseTo(1, 6);
  });

  it('water between the eye and the boat shows the hull; water beside it shows sky', () => {
    const eye = at(12, 1.6, 0);
    const toward = at(4, 0, 0);
    const v = unit([toward[0] - eye[0], toward[1] - eye[1], toward[2] - eye[2]]);
    const r = reflectDir(v, UP);
    expect(r[1]).toBeGreaterThan(0);
    expect(traceReflectors(toward, r, boat)?.reflector).toBe(hull);
    const aside = at(4, 0, 30);
    const v2 = unit([aside[0] - eye[0], aside[1] - eye[1], aside[2] - eye[2]]);
    expect(traceReflectors(aside, reflectDir(v2, UP), boat)).toBeNull();
  });

  it('a heeling boat leans its mast', () => {
    const [, leaning] = boatReflectors({ n: UP, heading: NORTH, waterline: 0, roll: 0.2, pitch: 0 });
    expect(Math.abs(leaning.center[0] - mast.center[0])).toBeGreaterThan(0.5);
    expect(Math.hypot(...leaning.basis[1])).toBeCloseTo(1, 6);
  });

  it('a ray starting inside or pointing away hits nothing', () => {
    expect(hitReflector(at(0, 0.1, 0), UP, hull)).toBeNull();
    expect(hitReflector(at(10, 0, 0), [1, 0, 0], hull)).toBeNull();
  });

  it('a box returns the face it was entered by', () => {
    const box: Reflector = { kind: 'box', center: at(0, 2, 0), basis: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], half: [1, 0.1, 5], color: [1, 1, 1] };
    const h = hitReflector(at(0, 0, 0), UP, box);
    expect(h?.t).toBeCloseTo(1.9, 6);
    expect(h?.normal).toEqual([0, -1, 0]);
  });

  it('the jetty is cut into flat boxes that follow the sea', () => {
    const site = { jettyStart: UP, jettyDir: NORTH, jettyLength: 40 } as DockSite;
    const boxes = jettyReflectors(site);
    expect(boxes).toHaveLength(3);
    for (const b of boxes) {
      expect(b.half[2] * 2).toBeLessThanOrEqual(15);
      expect(Math.hypot(...b.center)).toBeCloseTo(EARTH_RADIUS + 0.6 - 0.09, 6);
    }
    // Water under the planks sees their underside.
    const under = scaleTo(boxes[0].center, EARTH_RADIUS);
    expect(traceReflectors(under, unit(under), boxes)?.reflector).toBe(boxes[0]);
  });
});

function scaleTo(v: Vec3, r: number): Vec3 { const u = unit(v); return [u[0] * r, u[1] * r, u[2] * r]; }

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
    expect(shader.fragmentShader).toContain('waterReflection(vWrPos, seaLocalNormal, vSeaDist)');
    expect(shader.fragmentShader).toContain(WATER_REFLECTION_GLSL);
    expect(uniforms.uWrR0.value).toBeCloseTo(mediumR0(SEA_WATER), 9);
    expect(uniforms.uWrCenter.value).toHaveLength(MAX_REFLECTORS);
  });
});
