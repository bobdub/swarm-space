/**
 * EmberCropLayer — what grows in the fields of Ember's Brew and the yellow
 * bricks (`lib/brain/emberIsle/emberCrops.ts`): one instanced mesh for each
 * kind, standing on the island's own ground. The living ones are as big as
 * they have grown (`cropGrowth.ts`).
 */
import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { at, frameQuat } from '@/components/brain/sea/JettyMesh';
import { LIVING_CROPS, cropGrowth, cropsPicked, type LivingCrop } from '@/lib/brain/emberIsle/cropGrowth';
import { emberCrops, type Crop, type CropKind } from '@/lib/brain/emberIsle/emberCrops';
import { EMBER_ISLE_NORTH, emberIsleNormal } from '@/lib/brain/emberIsle/emberIslePlan';
import { groundElevationAt } from '@/lib/brain/groundHeight';
import { GROUND_NUDGE, blueberry, bush, mergeParts, type Part } from './emberIsleProps';

/** The turned earth lies this far over the ground (`EmberIsleLayer`): what rests on it lies on top. */
const SOIL_M = 0.08;
const GREEN = '#5f9a3a', DEEP = '#3f7d34', STRAW = '#d8b455', EAR = '#e8c24a';

/** A long thin leaf that rises from the stem and bends over: two flat halves. */
function blade(length: number, width: number, up: number, turn: number, y: number): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(width, length, 2, 3).translate(0, length / 2, 0);
  const p = g.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    const t = p.getY(i) / length, across = p.getX(i) * (1 - t * t * 0.9);
    p.setXYZ(i, across, up * length * t - length * 0.55 * t * t, length * t * 0.8 + Math.abs(across) * -0.2);
  }
  g.computeVertexNormals();
  return g.rotateY(turn).translate(0, y, 0);
}
const stem = (r: number, h: number, sides = 5) => new THREE.CylinderGeometry(r * 0.7, r, h + 0.1, sides).translate(0, (h - 0.1) / 2, 0);

function corn(): Part[] {
  const parts: Part[] = [[stem(0.03, 1.95), GREEN], [new THREE.ConeGeometry(0.06, 0.32, 5).translate(0, 2.08, 0), STRAW]];
  for (let i = 0; i < 7; i++) parts.push([blade(0.85, 0.11, 0.95, i * 2.4, 0.3 + i * 0.22), i % 2 ? GREEN : DEEP]);
  for (const [y, a] of [[0.95, 0.4], [1.2, 3.4]]) parts.push([new THREE.SphereGeometry(0.055, 7, 6).scale(1, 2.4, 1).rotateZ(-0.35).translate(0.07, y, 0).rotateY(a), EAR], [new THREE.ConeGeometry(0.065, 0.2, 6).rotateX(Math.PI).rotateZ(-0.35).translate(0.045, y - 0.07, 0).rotateY(a), DEEP]);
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

function pumpkin(): Part[] {
  const parts: Part[] = [];
  const one = (x: number, z: number, r: number, c: string) => {
    const g = new THREE.SphereGeometry(r, 20, 9);
    const p = g.getAttribute('position');
    for (let i = 0; i < p.count; i++) {
      // Ribbed, and dimpled at the top.
      const a = Math.atan2(p.getZ(i), p.getX(i)), k = 1 + 0.07 * Math.cos(a * 10), y = p.getY(i) / r;
      p.setXYZ(i, p.getX(i) * k * 1.12, p.getY(i) * 0.78 - (y > 0.8 ? (y - 0.8) * r * 0.8 : 0), p.getZ(i) * k * 1.12);
    }
    g.computeVertexNormals();
    parts.push([g.translate(x, r * 0.76, z), c], [new THREE.CylinderGeometry(0.03, 0.045, 0.17, 6).rotateZ(0.3).translate(x, r * 1.46, z), '#5a7a34']);
  };
  one(0, 0, 0.36, '#e07b22'); one(0.95, 0.35, 0.24, '#e8912e'); one(-0.5, 0.75, 0.19, '#d96f1c');
  const vine = new THREE.CatmullRomCurve3([[-1, 0.04, 0.9], [-0.4, 0.09, 0.45], [0, 0.05, 0.42], [0.5, 0.1, 0.1], [1.2, 0.04, 0.25]].map((v) => new THREE.Vector3(...v)));
  parts.push([new THREE.TubeGeometry(vine, 14, 0.022, 4), DEEP]);
  for (let i = 0; i < 9; i++) {
    const v = vine.getPoint(i / 8);
    parts.push([new THREE.CircleGeometry(0.17 + (i % 3) * 0.03, 6).rotateX(-Math.PI / 2 + 0.25).rotateY(i * 2.1).translate(v.x + Math.cos(i * 2.4) * 0.16, 0.2 + (i % 2) * 0.06, v.z + Math.sin(i * 2.4) * 0.16), i % 2 ? GREEN : DEEP]);
  }
  return parts;
}

function tobacco(): Part[] {
  const parts: Part[] = [[stem(0.03, 1.15), '#7aa04a']];
  for (let i = 0; i < 9; i++) parts.push([blade(0.62 - i * 0.035, 0.25 - i * 0.014, 0.95, i * 2.4, 0.12 + i * 0.105), i % 2 ? '#6fa046' : '#588a3a']);
  for (let i = 0; i < 4; i++) parts.push([new THREE.ConeGeometry(0.035, 0.12, 5).rotateX(Math.PI).translate(Math.cos(i * 1.57) * 0.06, 1.25, Math.sin(i * 1.57) * 0.06), '#e8b4c4']);
  return parts;
}

function tuft(): Part[] {
  return Array.from({ length: 7 }, (_, i): Part => [blade(0.6 + (i % 3) * 0.12, 0.055, 1.35, i * 2.4, -0.02), i % 3 ? GREEN : '#7fae4e']);
}

const brick = (): Part[] => [[new THREE.BoxGeometry(0.51, 0.12, 0.27).translate(0, 0.1, 0), '#e8b93a']];

const LOOKS: Record<CropKind, () => Part[]> = { corn, wheat, pumpkin, tobacco, tuft, bush, blueberry, brick };

/** How often the plants are looked at again (s), and in how many steps they grow. */
const LOOK_S = 5, STEPS = 40;

/** Bring a kind's plants to the size they have grown to. `shown` is the step each is drawn at, of `full` size. */
function grow(kind: LivingCrop, mesh: THREE.InstancedMesh, full: Float32Array, shown: Int8Array): void {
  const m = new THREE.Matrix4(), v = new THREE.Vector3();
  let changed = false;
  for (let i = 0; i < shown.length; i++) {
    const step = Math.floor(cropGrowth(kind, i) * STEPS);
    if (step === shown[i]) continue;
    shown[i] = step;
    mesh.setMatrixAt(i, m.fromArray(full, i * 16).scale(v.setScalar(Math.max(0.001, step / STEPS))));
    changed = true;
  }
  if (changed) mesh.instanceMatrix.needsUpdate = true;
}

function plant(kind: CropKind, crops: readonly Crop[], material: THREE.Material, middle: THREE.Vector3): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(mergeParts(LOOKS[kind]()), material, crops.length);
  const m = new THREE.Matrix4(), turn = new THREE.Matrix4();
  crops.forEach((c, i) => {
    const n = emberIsleNormal(c.x, c.z);
    m.compose(at(n, groundElevationAt(n) + (kind === 'pumpkin' ? SOIL_M : 0)).sub(middle), frameQuat(n, EMBER_ISLE_NORTH), new THREE.Vector3(c.size, c.size, c.size));
    // On the plan, turned from facing up it towards its right: the same way round as a compass.
    mesh.setMatrixAt(i, m.multiply(turn.makeRotationY(-c.turn)));
  });
  mesh.receiveShadow = true;
  mesh.computeBoundingSphere();
  return mesh;
}

export function EmberCropLayer({ middle, material }: { middle: THREE.Vector3; material: THREE.MeshStandardMaterial }) {
  // Leaves are single sheets, seen from both sides.
  const leaf = useMemo(() => {
    const m = material.clone();
    m.onBeforeCompile = material.onBeforeCompile;
    m.side = THREE.DoubleSide;
    // As near the eye as the soil it grows in, or the soil would cover its foot.
    m.polygonOffset = true;
    m.polygonOffsetFactor = GROUND_NUDGE.factor * 2;
    m.polygonOffsetUnits = GROUND_NUDGE.units * 2;
    return m;
  }, [material]);
  // The road lies pulled towards the eye (`makeInks`), and the bricks over it.
  const laid = useMemo(() => {
    const m = material.clone();
    m.onBeforeCompile = material.onBeforeCompile;
    m.polygonOffset = true;
    m.polygonOffsetFactor = -8;
    m.polygonOffsetUnits = -24;
    return m;
  }, [material]);
  const meshes = useMemo(() => (Object.keys(LOOKS) as CropKind[]).map((kind) => plant(kind, emberCrops()[kind], kind === 'brick' ? laid : leaf, middle)), [leaf, laid, middle]);
  const living = useMemo(() => LIVING_CROPS.map((kind) => {
    const mesh = meshes[(Object.keys(LOOKS) as CropKind[]).indexOf(kind)];
    return { kind, mesh, full: Float32Array.from(mesh.instanceMatrix.array), shown: new Int8Array(mesh.count).fill(STEPS) };
  }), [meshes]);
  const looked = useRef<{ at: number; picked: unknown; living: unknown }>({ at: -Infinity, picked: null, living: null });
  useFrame(({ clock }) => {
    const picked = cropsPicked.now(), was = looked.current;
    if (was.living === living && was.picked === picked && clock.elapsedTime - was.at < LOOK_S) return;
    looked.current = { at: clock.elapsedTime, picked, living };
    for (const l of living) grow(l.kind, l.mesh, l.full, l.shown);
  });
  useEffect(() => () => {
    for (const mesh of meshes) { mesh.geometry.dispose(); mesh.dispose(); }
    leaf.dispose();
    laid.dispose();
  }, [meshes, leaf, laid]);
  return <>{meshes.map((mesh) => <primitive key={mesh.uuid} object={mesh} dispose={null} />)}</>;
}
