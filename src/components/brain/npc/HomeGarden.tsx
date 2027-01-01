/**
 * HomeGarden — flowers beside a villager's door, the half ring of
 * vegetables behind its home and the crate its harvest is kept in. Read-only: how tall and how far picked the
 * vegetables are comes from the home block (`villageGarden.ts`).
 *
 * Drawn in the hut's own frame (door on +z). Plants are instanced, a few
 * draw calls a home, and only rebuilt when the garden's stamp changes.
 */
import { useLayoutEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { Still, StillYard } from '@/components/brain/Still';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { FLOWER_BED, HARVEST_CRATE, VEG_BED, drawnOffset } from '@/lib/brain/npc/villageHomeShape';
import { groundElevationAt } from '@/lib/brain/groundHeight';
import { tangentDirection } from '@/lib/world/landGrid';
import type { Crop } from '@/lib/brain/npc/villageGarden';
import { hash01 } from '@/lib/brain/npc/npcIdentity';

const SOIL = '#4a3220';
const LEAF = '#4f8a3a';
/** Top of the soil above the ground, and how deep the bed reaches. */
const BED_H = 0.14;
const BED_DEPTH = 0.4;
const PLANTS = 13;
const FLOWERS_A_SIDE = 7;
const PETALS = ['#e8505b', '#f4c542', '#f7f3ea', '#b66ad6', '#f08ab8', '#ff8a3c'];

interface Part {
  geometry: THREE.BufferGeometry;
  color: string;
  /** Grown only over the last part of the crop's life (its fruit). */
  fruit?: boolean;
}

const leafy = (r: number, h: number, sides = 7) => new THREE.ConeGeometry(r, h, sides).translate(0, h / 2, 0);
const ball = (r: number, sy: number, y: number, x = 0) =>
  new THREE.SphereGeometry(r, 10, 7).scale(1, sy, 1).translate(x, y, 0);

/** `n` thin leaves fanned out round the plant's foot, `lean` radians from upright. */
const fan = (n: number, r: number, h: number, lean: number, y = 0) => Array.from({ length: n }, (_, i) =>
  new THREE.ConeGeometry(r, h, 5).translate(0, h / 2, 0).rotateZ(lean).rotateY((i / n) * Math.PI * 2 + y * 3).translate(0, y, 0));

/** Each crop full grown, standing on y = 0. Shared by every home. */
const CROP_PARTS: Record<Crop, () => Part[]> = {
  cabbage: () => [
    { geometry: new THREE.ConeGeometry(0.28, 0.2, 9, 1, true).rotateX(Math.PI).translate(0, 0.1, 0), color: '#6fa35a' },
    { geometry: ball(0.18, 0.9, 0.16), color: '#a9cf7c', fruit: true },
  ],
  carrot: () => [
    { geometry: mergeGeometries(fan(7, 0.035, 0.42, 0.45)), color: LEAF },
    { geometry: ball(0.075, 0.8, 0.03), color: '#f0802a', fruit: true },
  ],
  corn: () => [
    { geometry: mergeGeometries([leafy(0.05, 1.3, 6), ...fan(3, 0.05, 0.6, 0.75, 0.2), ...fan(3, 0.045, 0.5, 0.7, 0.55)]), color: '#5f9a3c' },
    { geometry: ball(0.075, 2.1, 0.68, 0.1), color: '#f2cf4a', fruit: true },
  ],
  pumpkin: () => [
    { geometry: new THREE.SphereGeometry(0.27, 9, 5, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.5, 1), color: LEAF },
    { geometry: ball(0.2, 0.78, 0.16, 0.12), color: '#e8791f', fruit: true },
  ],
};
const _parts = new Map<Crop, Part[]>();
function cropParts(crop: Crop): Part[] {
  let p = _parts.get(crop);
  if (!p) { p = CROP_PARTS[crop](); _parts.set(crop, p); }
  return p;
}

let _stem: THREE.BufferGeometry | null = null;
let _bloom: THREE.BufferGeometry | null = null;
const stem = () => (_stem ??= mergeGeometries([new THREE.CylinderGeometry(0.014, 0.018, 0.34, 5).translate(0, 0.17, 0), ...fan(3, 0.03, 0.2, 0.7)]));
const bloom = () => (_bloom ??= ball(0.085, 0.65, 0.36));

interface Placed { x: number; y: number; z: number; turn: number; scale: number; color?: string }

/** Height of the ground at (x, z) in the hut's frame, above the ground under its middle. */
type Ground = (x: number, z: number) => number;

function groundRound(tx: number, tz: number, yaw: number): Ground {
  const under = groundElevationAt(tangentDirection(tx, tz));
  return (x, z) => {
    const { dx, dz } = drawnOffset(x, z, yaw);
    return groundElevationAt(tangentDirection(tx + dx, tz + dz)) - under;
  };
}

interface Bed { inner: number; outer: number; from: number; to: number }

/** A bed of soil: a ring sector raised a little off the ground, following its slope. */
function bedGeometry(bed: Bed, ground: Ground): THREE.BufferGeometry {
  // Shape angles run from +x towards +y; laid flat, +y becomes −z, so door angle a is a − 90°.
  const a = bed.from - Math.PI / 2;
  const b = bed.to - Math.PI / 2;
  const s = new THREE.Shape();
  s.absarc(0, 0, bed.outer, a, b, false);
  s.absarc(0, 0, bed.inner, b, a, true);
  const g = new THREE.ExtrudeGeometry(s, { depth: BED_DEPTH, bevelEnabled: false, curveSegments: 20 })
    .rotateX(-Math.PI / 2)
    .translate(0, BED_H - BED_DEPTH, 0);
  const p = g.getAttribute('position');
  for (let i = 0; i < p.count; i++) p.setY(i, p.getY(i) + ground(p.getX(i), p.getZ(i)));
  g.computeVertexNormals();
  return g;
}

const mirrored = (bed: Bed): Bed => ({ ...bed, from: -bed.to, to: -bed.from });
const BEDS: readonly Bed[] = [VEG_BED, FLOWER_BED, mirrored(FLOWER_BED)];

function Plants({ geometry, color, at }: { geometry: THREE.BufferGeometry; color?: string; at: readonly Placed[] }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    const o = new THREE.Object3D();
    const c = new THREE.Color();
    at.forEach((p, i) => {
      o.position.set(p.x, p.y, p.z);
      o.rotation.set(0, p.turn, 0);
      o.scale.setScalar(p.scale);
      o.updateMatrix();
      mesh.setMatrixAt(i, o.matrix);
      if (p.color) mesh.setColorAt(i, c.set(p.color));
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [at]);
  if (at.length === 0) return null;
  return (
    // The shared geometry outlives any one home: never dispose of it here.
    <instancedMesh key={at.length} ref={ref} args={[geometry, undefined, at.length]} dispose={null} castShadow>
      <meshStandardMaterial color={color ?? '#ffffff'} roughness={0.9} side={THREE.DoubleSide} />
    </instancedMesh>
  );
}

/** Evenly along a bed, in two staggered rows, each plant a little its own. */
function rows(name: string, bed: Bed, n: number, ground: Ground): Placed[] {
  return Array.from({ length: n }, (_, i) => {
    const a = bed.from + ((i + 0.5) / n) * (bed.to - bed.from);
    const r = bed.inner + (bed.outer - bed.inner) * (i % 2 ? 0.7 : 0.3);
    const own = hash01(`${name}:plant:${bed.from}:${i}`);
    const x = Math.sin(a) * r;
    const z = Math.cos(a) * r;
    return { x, y: ground(x, z) + BED_H - 0.02, z, turn: own * Math.PI * 2, scale: 0.85 + own * 0.3 };
  });
}

/** One picked vegetable of each crop, centred on its middle. */
const PICKED: Record<Crop, { make: () => THREE.BufferGeometry; color: string }> = {
  cabbage: { make: () => ball(0.12, 0.9, 0), color: '#a9cf7c' },
  carrot: { make: () => new THREE.ConeGeometry(0.055, 0.32, 7).rotateZ(Math.PI / 2), color: '#f0802a' },
  corn: { make: () => ball(0.065, 2.3, 0).rotateZ(Math.PI / 2), color: '#f2cf4a' },
  pumpkin: { make: () => ball(0.135, 0.78, 0), color: '#e8791f' },
};
const _picked = new Map<Crop, THREE.BufferGeometry>();
function pickedGeometry(crop: Crop): THREE.BufferGeometry {
  let g = _picked.get(crop);
  if (!g) { g = PICKED[crop].make(); _picked.set(crop, g); }
  return g;
}

const CRATE_WOOD = '#9a6a3c';
let _crate: THREE.BufferGeometry | null = null;
/** An open wooden box standing on y = 0. */
function crateGeometry(): THREE.BufferGeometry {
  if (_crate) return _crate;
  const { width: w, depth: d, height: h } = HARVEST_CRATE;
  const t = 0.04;
  const board = (x: number, y: number, z: number, sx: number, sy: number, sz: number) =>
    new THREE.BoxGeometry(sx, sy, sz).translate(x, y, z);
  // The floor reaches down, so no gap shows where the ground falls away.
  const boards = [board(0, -0.05, 0, w, 0.3, d)];
  for (const side of [-1, 1]) {
    boards.push(board(side * (w - t) / 2, h / 2, 0, t, h, d));
    for (const y of [0.1, 0.3]) boards.push(board(0, y, side * (d - t) / 2, w, 0.16, t));
  }
  _crate = mergeGeometries(boards);
  return _crate;
}

/** Where the picked vegetables lie in the crate, bottom layer first. */
const CRATE_SPOTS: ReadonlyArray<[number, number, number]> = [
  ...[-0.33, -0.11, 0.11, 0.33].flatMap((x): Array<[number, number, number]> => [[x, 0.21, -0.11], [x, 0.21, 0.11]]),
  ...[-0.26, 0, 0.26].map((x): [number, number, number] => [x, 0.37, 0.02]),
  [-0.13, 0.5, -0.02],
  [0.13, 0.5, 0.03],
];

export interface CrateState {
  /** Side of the home it stands on, along the drawn x. */
  side: 1 | -1;
  crop: Crop;
  /** Share of a full harvest in it, 0 → 1. */
  left: number;
}

function HarvestCrate({ name, y, side, crop, left }: CrateState & { name: string; y: number }) {
  // Any food left at all shows as at least one vegetable.
  const count = Math.ceil(left * CRATE_SPOTS.length);
  const pile = useMemo(() => CRATE_SPOTS.slice(0, count).map(([px, py, pz], i): Placed => {
    const own = hash01(`${name}:crate:${i}`);
    return { x: px, y: py, z: pz, turn: (own - 0.5) * 0.9, scale: 0.9 + own * 0.2 };
  }), [name, count]);
  const a = HARVEST_CRATE.angle * side;
  return (
    <group position={[Math.sin(a) * HARVEST_CRATE.r, y, Math.cos(a) * HARVEST_CRATE.r]} rotation={[0, a, 0]}>
      <Still>
      <mesh geometry={crateGeometry()} dispose={null} castShadow receiveShadow>
        <meshStandardMaterial color={CRATE_WOOD} roughness={0.9} />
      </mesh>
      </Still>
      <Plants key={crop} geometry={pickedGeometry(crop)} color={PICKED[crop].color} at={pile} />
    </group>
  );
}

interface HomeGardenProps {
  name: string;
  /** Where the hut stands (tangent plane) and how it is turned. */
  tx: number;
  tz: number;
  yaw: number;
  growth: number;
  picked: number;
  crop: Crop;
  crate: CrateState;
}

export function HomeGarden({ name, tx, tz, yaw, growth, picked, crop, crate }: HomeGardenProps) {
  // The plot can't be dug, so its ground only needs reading once.
  const { beds, flowers, vegetables, crateY } = useMemo(() => {
    const ground = groundRound(tx, tz, yaw);
    const crateAt = HARVEST_CRATE.angle * crate.side;
    return {
      crateY: ground(Math.sin(crateAt) * HARVEST_CRATE.r, Math.cos(crateAt) * HARVEST_CRATE.r),
      beds: BEDS.map((bed) => bedGeometry(bed, ground)),
      flowers: [FLOWER_BED, mirrored(FLOWER_BED)]
        .flatMap((bed) => rows(name, bed, FLOWERS_A_SIDE, ground))
        .map((p, i) => ({ ...p, color: PETALS[Math.floor(hash01(`${name}:petal:${i}`) * PETALS.length)] })),
      vegetables: rows(name, VEG_BED, PLANTS, ground),
    };
  }, [name, tx, tz, yaw, crate.side]);
  const { leaves, fruit } = useMemo(() => {
    const standing = vegetables.slice(Math.floor(picked * PLANTS));
    const sized = (k: number) => standing.map((p) => ({ ...p, scale: p.scale * k }));
    const ripening = Math.max(0, (growth - 0.6) / 0.4);
    return {
      leaves: sized(0.15 + 0.85 * Math.min(1, growth / 0.8)),
      fruit: ripening > 0 ? sized(0.3 + 0.7 * ripening) : [],
    };
  }, [vegetables, growth, picked]);
  return (
    <group>
      <Still of={crate.side}>
      {beds.map((g, i) => (
        <mesh key={i} geometry={g} receiveShadow>
          <meshStandardMaterial color={SOIL} roughness={1} />
        </mesh>
      ))}
      </Still>
      <Plants geometry={stem()} color={LEAF} at={flowers} />
      <Plants geometry={bloom()} at={flowers} />
      <HarvestCrate name={name} y={crateY} {...crate} />
      {cropParts(crop).map((p, i) => (
        <Plants key={`${crop}:${i}`} geometry={p.geometry} color={p.color} at={p.fruit ? fruit : leaves} />
      ))}
    </group>
  );
}
