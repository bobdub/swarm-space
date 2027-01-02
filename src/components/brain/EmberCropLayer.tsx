/**
 * EmberCropLayer — what grows in the fields of Ember's Brew and the yellow
 * bricks (`lib/brain/emberIsle/emberCrops.ts`), standing on the island's own
 * ground: instanced meshes, one for each patch of a kind (`cropPatches.ts`),
 * so that what is out of view is not drawn and what is far off is drawn plainly. The living ones are as big as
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
import { networkNow } from '@/lib/time/networkClock';
import { cropDetail, cropPatches } from '@/lib/brain/emberIsle/cropPatches';
import { CROP_SHAPES } from './emberCropShapes';
import { GROUND_NUDGE, mergeParts } from './emberIsleProps';

/** The turned earth lies this far over the ground (`EmberIsleLayer`): what rests on it lies on top. */
const SOIL_M = 0.08;
/** How often a patch's plants are looked at again (s), and in how many steps they grow. */
const LOOK_S = 5, STEPS = 40;
/** Patches further off are left as they are (m), and of the others so many a frame are looked at, besides those close by. */
const GROW_M = 400, GROW_PATCHES = 4;

/** One patch of a field. `which` are its plants' numbers among their kind, `shown` the step each is drawn at, of `full` size. */
interface Patch { kind: CropKind; mesh: THREE.InstancedMesh; which: readonly number[]; full: Float32Array; shown: Int8Array; shapes: readonly THREE.BufferGeometry[]; detail: number; /** When its plants were last looked at (s). */ looked: number }

/** Bring a patch's plants to the size they have grown to. */
function grow(kind: LivingCrop, { mesh, which, full, shown }: Patch): void {
  const m = new THREE.Matrix4(), v = new THREE.Vector3();
  // One time for all: asking the clock for each of thousands took longer than all the rest.
  const now = networkNow();
  let changed = false;
  for (let i = 0; i < shown.length; i++) {
    const step = Math.floor(cropGrowth(kind, which[i], now) * STEPS);
    if (step === shown[i]) continue;
    shown[i] = step;
    mesh.setMatrixAt(i, m.fromArray(full, i * 16).scale(v.setScalar(Math.max(0.001, step / STEPS))));
    changed = true;
  }
  if (changed) mesh.instanceMatrix.needsUpdate = true;
}

/** A kind's plants in patches, so that only those in view are drawn, each with the shape its distance asks for. */
function plant(kind: CropKind, crops: readonly Crop[], material: THREE.Material, middle: THREE.Vector3): Patch[] {
  const shapes = CROP_SHAPES[kind].map((parts) => mergeParts(parts()));
  const m = new THREE.Matrix4(), turn = new THREE.Matrix4();
  return cropPatches(crops).map((which) => {
    const mesh = new THREE.InstancedMesh(shapes[0], material, which.length);
    which.forEach((of, i) => {
      const c = crops[of], n = emberIsleNormal(c.x, c.z);
      m.compose(at(n, groundElevationAt(n) + (kind === 'pumpkin' ? SOIL_M : 0)).sub(middle), frameQuat(n, EMBER_ISLE_NORTH), new THREE.Vector3(c.size, c.size, c.size));
      // On the plan, turned from facing up it towards its right: the same way round as a compass.
      mesh.setMatrixAt(i, m.multiply(turn.makeRotationY(-c.turn)));
    });
    mesh.receiveShadow = true;
    // Worked out at full size, so a patch that grows never outgrows it.
    mesh.computeBoundingSphere();
    return { kind, mesh, which, full: Float32Array.from(mesh.instanceMatrix.array), shown: new Int8Array(which.length).fill(STEPS), shapes, detail: 0, looked: -Infinity };
  });
}

const isLiving = (kind: CropKind): kind is LivingCrop => (LIVING_CROPS as readonly CropKind[]).includes(kind);
const eye = new THREE.Vector3();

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
  const field = useMemo(() => {
    const patches = (Object.keys(CROP_SHAPES) as CropKind[]).flatMap((kind) => plant(kind, emberCrops()[kind], kind === 'brick' ? laid : leaf, middle));
    const group = new THREE.Group();
    group.add(...patches.map((p) => p.mesh));
    return { group, patches };
  }, [leaf, laid, middle]);
  const picked = useRef<unknown>(null);
  useFrame(({ clock, camera }) => {
    field.group.worldToLocal(eye.setFromMatrixPosition(camera.matrixWorld));
    const now = clock.elapsedTime, taken = cropsPicked.now(), again = picked.current !== taken;
    picked.current = taken;
    let left = GROW_PATCHES;
    for (const p of field.patches) {
      const { center, radius } = p.mesh.boundingSphere!, away = eye.distanceTo(center) - radius;
      p.detail = cropDetail(away, p.detail);
      p.mesh.geometry = p.shapes[Math.min(p.detail, p.shapes.length - 1)];
      if (again) p.looked = -Infinity;
      if (!isLiving(p.kind) || away > GROW_M || now - p.looked < LOOK_S || (p.detail > 0 && left-- <= 0)) continue;
      p.looked = now;
      grow(p.kind, p);
    }
  });
  useEffect(() => () => {
    for (const { mesh, shapes } of field.patches) { for (const shape of shapes) shape.dispose(); mesh.dispose(); }
    leaf.dispose();
    laid.dispose();
  }, [field, leaf, laid]);
  return <primitive object={field.group} dispose={null} />;
}
