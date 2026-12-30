/**
 * Scarecrow — a straw man on a post by the village pond (the Well of Souls),
 * with a crow that isn't scared of it. Its spot is in `scarecrowSite.ts`.
 *
 * Built once as a single vertex-coloured geometry, so it costs one draw call.
 * In its own frame it stands on y = 0 and faces −Z, as `frameQuat` lays things.
 */
import { useMemo } from 'react';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { EarthLocalGroup, at, frameQuat } from '@/components/brain/sea/JettyMesh';
import { groundElevationAt } from '@/lib/brain/groundHeight';
import { scarecrowSite } from '@/lib/brain/nature/scarecrowSite';
import { hash01 } from '@/lib/brain/npc/npcIdentity';

const WOOD = '#7a5230';
const STRAW = '#d9b451';
const SACK = '#c9a877';
const SHIRT = '#a63d2f';
const TROUSERS = '#3f5575';
const PATCH = '#e0c15a';
const HAT = '#6b4a2b';
const BAND = '#2f6b4f';
const INK = '#241a14';
const BEAK = '#d98e2b';

/** Height of the shoulders, and of the middle of the head (m). */
const SHOULDER_Y = 1.45;
const HEAD_Y = 1.78;
/** How far each sleeve reaches from the middle (m). */
const ARM_M = 0.72;
/** The post runs on this far into the ground, which may slope (m). */
const POST_DEPTH_M = 0.4;

/** One part in one colour, stripped to what merges: position, normal, colour. */
function part(geometry: THREE.BufferGeometry, color: string): THREE.BufferGeometry {
  const g = geometry.index ? geometry.toNonIndexed() : geometry;
  g.deleteAttribute('uv');
  const c = new THREE.Color(color);
  const n = g.getAttribute('position').count;
  const colors = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) c.toArray(colors, i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return g;
}

const tube = (top: number, bottom: number, h: number, sides = 10) => new THREE.CylinderGeometry(top, bottom, h, sides);
const ball = (r: number) => new THREE.SphereGeometry(r, 14, 10);
const box = (x: number, y: number, z: number) => new THREE.BoxGeometry(x, y, z);

/** `count` straws poking out of a cuff at the origin, along +Y. */
function straws(count: number, length: number, seed: string): THREE.BufferGeometry[] {
  return Array.from({ length: count }, (_, i) => {
    const l = length * (0.7 + 0.5 * hash01(`${seed}:${i}:l`));
    return part(
      new THREE.ConeGeometry(0.013, l, 4)
        .translate(0, l / 2, 0)
        .rotateZ(0.15 + 0.45 * hash01(`${seed}:${i}:a`))
        .rotateY((i / count) * Math.PI * 2),
      STRAW,
    );
  });
}

function crow(): THREE.BufferGeometry[] {
  return [
    part(ball(0.075).scale(0.85, 0.85, 1.5).rotateX(0.35).translate(0, 0.1, 0), INK),
    part(ball(0.05).translate(0, 0.19, -0.09), INK),
    part(new THREE.ConeGeometry(0.018, 0.075, 6).rotateX(-Math.PI / 2).translate(0, 0.185, -0.17), BEAK),
    part(box(0.07, 0.012, 0.14).rotateX(-0.3).translate(0, 0.06, 0.16), INK),
    ...[-0.025, 0.025].map((x) => part(tube(0.006, 0.006, 0.07, 5).translate(x, 0.02, 0), BEAK)),
  ];
}

function buildScarecrow(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [
    part(tube(0.04, 0.05, HEAD_Y + POST_DEPTH_M).translate(0, (HEAD_Y - POST_DEPTH_M) / 2, 0.03), WOOD),
    part(tube(0.03, 0.03, ARM_M * 2 + 0.36).rotateZ(Math.PI / 2).translate(0, SHOULDER_Y, 0.03), WOOD),
    // Shirt, belt and patch.
    part(tube(0.2, 0.24, 0.62, 12).scale(1, 1, 0.7).translate(0, 1.2, 0), SHIRT),
    part(tube(0.25, 0.25, 0.05, 12).scale(1, 1, 0.72).translate(0, 0.92, 0), WOOD),
    part(box(0.13, 0.13, 0.02).rotateZ(0.2).translate(0.07, 1.22, -0.155), PATCH),
    // Head, hat and face.
    part(ball(0.17).scale(1, 1.1, 1).translate(0, HEAD_Y, 0), SACK),
    part(tube(0.075, 0.12, 0.08).translate(0, HEAD_Y - 0.17, 0), STRAW),
    part(tube(0.34, 0.36, 0.025, 18).rotateZ(0.08).translate(0, HEAD_Y + 0.12, 0), HAT),
    part(tube(0.19, 0.2, 0.06, 14).rotateZ(0.08).translate(0, HEAD_Y + 0.15, 0), BAND),
    part(new THREE.ConeGeometry(0.19, 0.36, 14).rotateZ(0.14).translate(-0.02, HEAD_Y + 0.34, 0), HAT),
    ...[-0.062, 0.062].map((x) => part(ball(0.026).translate(x, HEAD_Y + 0.03, -0.157), INK)),
    part(new THREE.ConeGeometry(0.028, 0.09, 6).rotateX(-Math.PI / 2).translate(0, HEAD_Y - 0.02, -0.2), BEAK),
    part(new THREE.TorusGeometry(0.075, 0.009, 5, 12, Math.PI).rotateZ(Math.PI).translate(0, HEAD_Y - 0.05, -0.155), INK),
  ];
  for (const side of [-1, 1]) {
    // Sleeves out along the crossbar, with straw for hands.
    parts.push(part(tube(0.085, 0.115, ARM_M).rotateZ(-side * Math.PI / 2).translate((side * ARM_M) / 2, SHOULDER_Y, 0), SHIRT));
    for (const s of straws(9, 0.24, `hand${side}`)) parts.push(s.rotateZ(-side * Math.PI / 2).translate(side * (ARM_M - 0.02), SHOULDER_Y, 0));
    // Trouser legs hanging clear of the ground, with straw for feet.
    parts.push(part(tube(0.115, 0.085, 0.6).rotateZ(side * 0.08).translate(side * 0.115, 0.64, 0), TROUSERS));
    for (const s of straws(9, 0.2, `foot${side}`)) parts.push(s.rotateX(Math.PI).translate(side * 0.14, 0.37, 0));
  }
  for (const s of straws(12, 0.16, 'collar')) parts.push(s.scale(1.6, 1, 1.6).translate(0, SHOULDER_Y + 0.06, 0));
  for (const c of crow()) parts.push(c.rotateY(0.5).translate(0.5, SHOULDER_Y + 0.1, 0));
  const merged = mergeGeometries(parts);
  parts.forEach((p) => p.dispose());
  return merged;
}

let _geometry: THREE.BufferGeometry | null = null;

export function Scarecrow() {
  const geometry = useMemo(() => (_geometry ??= buildScarecrow()), []);
  const { position, quaternion } = useMemo(() => {
    const { normal, toWater } = scarecrowSite();
    return { position: at(normal, groundElevationAt(normal)), quaternion: frameQuat(normal, toWater) };
  }, []);
  return (
    <EarthLocalGroup>
      {/* The geometry is shared and kept for the next visit. */}
      <mesh geometry={geometry} position={position} quaternion={quaternion} castShadow receiveShadow dispose={null}>
        <meshStandardMaterial vertexColors roughness={0.95} />
      </mesh>
    </EarthLocalGroup>
  );
}
