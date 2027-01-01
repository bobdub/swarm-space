/**
 * emberCropShapes — what each plant in the fields of Ember's Brew looks like
 * (`EmberCropLayer.tsx`). The fields hold thousands of them, so each kind also
 * has plainer shapes for when it stands further off: same size, same colours.
 */
import * as THREE from 'three';
import type { CropKind } from '@/lib/brain/emberIsle/emberCrops';
import { blueberry, bush, type Part } from './emberIsleProps';

const GREEN = '#5f9a3a', DEEP = '#3f7d34', STRAW = '#d8b455', EAR = '#e8c24a';

/** A long thin leaf that rises from the stem and bends over: two flat halves, or a single strip of `bends` pieces. */
function blade(length: number, width: number, up: number, turn: number, y: number, bends = 0): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(width, length, bends ? 1 : 2, bends || 3).translate(0, length / 2, 0);
  const p = g.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    const t = p.getY(i) / length, across = p.getX(i) * (1 - t * t * 0.9);
    p.setXYZ(i, across, up * length * t - length * 0.55 * t * t, length * t * 0.8 + Math.abs(across) * -0.2);
  }
  g.computeVertexNormals();
  return g.rotateY(turn).translate(0, y, 0);
}
const stem = (r: number, h: number, sides = 5, open = false) => new THREE.CylinderGeometry(r * 0.7, r, h + 0.1, sides, 1, open).translate(0, (h - 0.1) / 2, 0);
/** A flat stem with its foot on the ground: one triangle. */
const spike = (r: number, h: number) => new THREE.BufferGeometry()
  .setAttribute('position', new THREE.Float32BufferAttribute([-r, -0.1, 0, r, -0.1, 0, 0, h, 0], 3))
  .setAttribute('normal', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1], 3));

function corn(): Part[] {
  const parts: Part[] = [[stem(0.03, 1.95), GREEN], [new THREE.ConeGeometry(0.06, 0.32, 5).translate(0, 2.08, 0), STRAW]];
  for (let i = 0; i < 7; i++) parts.push([blade(0.85, 0.11, 0.95, i * 2.4, 0.3 + i * 0.22), i % 2 ? GREEN : DEEP]);
  for (const [y, a] of [[0.95, 0.4], [1.2, 3.4]]) parts.push([new THREE.SphereGeometry(0.055, 7, 6).scale(1, 2.4, 1).rotateZ(-0.35).translate(0.07, y, 0).rotateY(a), EAR], [new THREE.ConeGeometry(0.065, 0.2, 6).rotateX(Math.PI).rotateZ(-0.35).translate(0.045, y - 0.07, 0).rotateY(a), DEEP]);
  return parts;
}

function cornAway(far: boolean): Part[] {
  const parts: Part[] = [[far ? spike(0.035, 2) : stem(0.03, 1.95, 3, true), GREEN], [new THREE.ConeGeometry(0.06, 0.32, 3, 1, true).translate(0, 2.08, 0), STRAW]];
  for (let i = 0; i < 7; i++) parts.push([blade(0.85, 0.11, 0.95, i * 2.4, 0.3 + i * 0.22, far ? 2 : 3), i % 2 ? GREEN : DEEP]);
  for (const [y, a] of [[0.95, 0.4], [1.2, 3.4]]) {
    parts.push([(far ? new THREE.SphereGeometry(0.065, 3, 2) : new THREE.SphereGeometry(0.058, 5, 4)).scale(1, 2.4, 1).rotateZ(-0.35).translate(0.07, y, 0).rotateY(a), EAR]);
    if (!far) parts.push([new THREE.ConeGeometry(0.065, 0.2, 4, 1, true).rotateX(Math.PI).rotateZ(-0.35).translate(0.045, y - 0.07, 0).rotateY(a), DEEP]);
  }
  return parts;
}

function wheat(): Part[] {
  const parts: Part[] = [];
  for (let i = 0; i < 8; i++) {
    const a = i * 2.4, r = 0.05 + i * 0.026, x = Math.cos(a) * r, z = Math.sin(a) * r, h = 0.85 + (i % 3) * 0.08;
    parts.push([new THREE.CylinderGeometry(0.007, 0.01, h, 3).translate(x, h / 2 - 0.05, z), '#c9a548'], [new THREE.SphereGeometry(0.026, 5, 4).scale(1, 3.6, 1).rotateZ(-Math.cos(a) * 0.3).translate(x * 1.1, h + 0.02, z * 1.1), i % 2 ? STRAW : '#e6c96a']);
  }
  return parts;
}

function wheatAway(far: boolean): Part[] {
  const parts: Part[] = [];
  // Far off, every other stalk stands for two.
  for (let i = far ? 1 : 0; i < 8; i += far ? 2 : 1) {
    const a = i * 2.4, r = 0.05 + i * 0.026, x = Math.cos(a) * r, z = Math.sin(a) * r, h = 0.85 + (i % 3) * 0.08;
    parts.push([(far ? spike(0.016, h) : new THREE.CylinderGeometry(0.007, 0.01, h, 3, 1, true).translate(0, h / 2 - 0.05, 0)).translate(x, 0, z), '#c9a548']);
    parts.push([new THREE.SphereGeometry(far ? 0.045 : 0.03, far ? 3 : 4, 2).scale(1, far ? 2.4 : 3.3, 1).rotateZ(-Math.cos(a) * 0.3).translate(x * 1.1, h + 0.02, z * 1.1), (far ? i % 4 === 1 : i % 2) ? STRAW : '#e6c96a']);
  }
  return parts;
}

/** `round` and `high`: into how many pieces each pumpkin is cut. */
function pumpkin(round = 20, high = 9): Part[] {
  const parts: Part[] = [], away = high < 9, far = round < 20;
  const one = (x: number, z: number, r: number, c: string) => {
    const g = new THREE.SphereGeometry(r, round, high);
    const p = g.getAttribute('position');
    for (let i = 0; i < p.count; i++) {
      // Ribbed, and dimpled at the top.
      const a = Math.atan2(p.getZ(i), p.getX(i)), k = far ? 1 : 1 + 0.07 * Math.cos(a * 10), y = p.getY(i) / r;
      p.setXYZ(i, p.getX(i) * k * 1.12, p.getY(i) * 0.78 - (y > 0.8 ? (y - 0.8) * r * 0.8 : 0), p.getZ(i) * k * 1.12);
    }
    g.computeVertexNormals();
    parts.push([g.translate(x, r * 0.76, z), c], [new THREE.CylinderGeometry(0.03, 0.045, 0.17, away ? 3 : 6, 1, away).rotateZ(0.3).translate(x, r * 1.46, z), '#5a7a34']);
  };
  one(0, 0, 0.36, '#e07b22'); one(0.95, 0.35, 0.24, '#e8912e'); one(-0.5, 0.75, 0.19, '#d96f1c');
  const vine = new THREE.CatmullRomCurve3([[-1, 0.04, 0.9], [-0.4, 0.09, 0.45], [0, 0.05, 0.42], [0.5, 0.1, 0.1], [1.2, 0.04, 0.25]].map((v) => new THREE.Vector3(...v)));
  parts.push([new THREE.TubeGeometry(vine, away ? 6 : 14, 0.022, away ? 3 : 4), DEEP]);
  for (let i = 0; i < 9; i++) {
    const v = vine.getPoint(i / 8);
    parts.push([new THREE.CircleGeometry(0.17 + (i % 3) * 0.03, far ? 4 : 6).rotateX(-Math.PI / 2 + 0.25).rotateY(i * 2.1).translate(v.x + Math.cos(i * 2.4) * 0.16, 0.2 + (i % 2) * 0.06, v.z + Math.sin(i * 2.4) * 0.16), i % 2 ? GREEN : DEEP]);
  }
  return parts;
}

/** `bends`: as `blade`'s, for a plant further off. */
function tobacco(bends = 0): Part[] {
  const parts: Part[] = [[bends ? stem(0.03, 1.15, 3, true) : stem(0.03, 1.15), '#7aa04a']];
  for (let i = 0; i < 9; i++) parts.push([blade(0.62 - i * 0.035, 0.25 - i * 0.014, 0.95, i * 2.4, 0.12 + i * 0.105, bends), i % 2 ? '#6fa046' : '#588a3a']);
  for (let i = 0; i < 4; i++) parts.push([new THREE.ConeGeometry(0.035, 0.12, bends ? 3 : 5, 1, bends > 0).rotateX(Math.PI).translate(Math.cos(i * 1.57) * 0.06, 1.25, Math.sin(i * 1.57) * 0.06), '#e8b4c4']);
  return parts;
}

function tuft(bends = 0): Part[] {
  return Array.from({ length: 7 }, (_, i): Part => [blade(0.6 + (i % 3) * 0.12, 0.055, 1.35, i * 2.4, -0.02, bends), i % 3 ? GREEN : '#7fae4e']);
}

const brick = (): Part[] => [[new THREE.BoxGeometry(0.51, 0.12, 0.27).translate(0, 0.1, 0), '#e8b93a']];

/** Every kind near by, further off, and far off (`CROP_NEAR_M`, `CROP_FAR_M`): the same plant in fewer and fewer triangles. */
export const CROP_SHAPES: Record<CropKind, readonly (() => Part[])[]> = {
  corn: [corn, () => cornAway(false), () => cornAway(true)],
  wheat: [wheat, () => wheatAway(false), () => wheatAway(true)],
  pumpkin: [() => pumpkin(), () => pumpkin(20, 6), () => pumpkin(10, 5)],
  tobacco: [() => tobacco(), () => tobacco(3), () => tobacco(2)],
  tuft: [() => tuft(), () => tuft(3), () => tuft(2)],
  bush: [() => bush(), () => bush(9, 7), () => bush(7, 5)],
  blueberry: [() => blueberry(), () => blueberry(() => new THREE.OctahedronGeometry(0.055, 0)), () => blueberry(() => new THREE.TetrahedronGeometry(0.065, 0))],
  brick: [brick],
};
