/**
 * UnicycleModel: the unicycle, standing on its tyre at the origin, +Y up and
 * rolling towards +Z, in metres. One model for the one ridden
 * (`RemoteAvatarBody`), carried (`HeldToolMesh`) and left standing
 * (`UserPlacementsLayer`).
 */
import { useMemo, type Ref } from 'react';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { DARK_WOOD, IRON, PENNANT, WOOD } from '@/components/world/toolLook';

export const WHEEL_R = 0.3;
/** Top of the seat over the ground. */
export const SEAT_M = 0.86;
/** How far a rider is raised: the avatars are all body and little leg, so they sit down over the seat. */
export const RIDER_LIFT_M = 0.7;

const TYRE_R = 0.028;
const CRANK_M = 0.13;
const HUB_HALF = 0.07;
const SPOKES = 12;

interface Shapes {
  tyre: THREE.BufferGeometry; rim: THREE.BufferGeometry; crank: THREE.BufferGeometry;
  pedals: THREE.BufferGeometry; frame: THREE.BufferGeometry; seat: THREE.BufferGeometry;
}
let shared: Shapes | null = null;

/** A round bar from one point to another. */
function bar(a: THREE.Vector3, b: THREE.Vector3, r: number): THREE.BufferGeometry {
  const along = b.clone().sub(a);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), along.clone().normalize());
  return new THREE.CylinderGeometry(r, r, along.length(), 8)
    .applyQuaternion(q).translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
}
const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/** Built once and shared by every unicycle in the world, so never disposed. */
function shapes(): Shapes {
  if (shared) return shared;
  const rimR = WHEEL_R - 2 * TYRE_R;
  // The wheel turns about X, so a ring drawn in XY is stood along Z.
  const ring = (r: number, t: number) => new THREE.TorusGeometry(r, t, 10, 40).rotateY(Math.PI / 2);
  const spokes = Array.from({ length: SPOKES }, (_, i) => {
    const a = (i / SPOKES) * Math.PI * 2;
    return bar(v(i % 2 ? 0.03 : -0.03, 0, 0), v(0, Math.cos(a) * rimR, Math.sin(a) * rimR), 0.005);
  });
  const out = HUB_HALF + 0.02;
  const forkTop = WHEEL_R * 2 + 0.05 - WHEEL_R;
  shared = {
    tyre: ring(WHEEL_R - TYRE_R, TYRE_R),
    rim: mergeGeometries([ring(rimR, 0.013), ...spokes])!,
    crank: mergeGeometries([
      bar(v(-out, 0, 0), v(out, 0, 0), 0.018),
      bar(v(out, 0, 0), v(out, 0, CRANK_M), 0.012),
      bar(v(-out, 0, 0), v(-out, 0, -CRANK_M), 0.012),
    ])!,
    pedals: mergeGeometries([
      new THREE.BoxGeometry(0.1, 0.022, 0.08).translate(out + 0.06, 0, CRANK_M),
      new THREE.BoxGeometry(0.1, 0.022, 0.08).translate(-out - 0.06, 0, -CRANK_M),
    ])!,
    frame: mergeGeometries([
      bar(v(HUB_HALF, 0, 0), v(HUB_HALF * 0.8, forkTop, 0), 0.016),
      bar(v(-HUB_HALF, 0, 0), v(-HUB_HALF * 0.8, forkTop, 0), 0.016),
      bar(v(-HUB_HALF, forkTop, 0), v(HUB_HALF, forkTop, 0), 0.02),
      bar(v(0, forkTop, 0), v(0, SEAT_M - WHEEL_R - 0.03, 0), 0.018),
    ])!,
    seat: new THREE.CapsuleGeometry(0.055, 0.17, 6, 14).rotateX(Math.PI / 2).scale(1.15, 0.7, 1)
      .translate(0, SEAT_M - WHEEL_R - 0.038, 0.01),
  };
  return shared;
}

/** `wheelRef` is the part that turns: rotate it about X. */
export function UnicycleModel({ wheelRef, glow = 0 }: { wheelRef?: Ref<THREE.Group>; glow?: number }) {
  const geo = useMemo(shapes, []);
  const shine = (color: string) => ({ color, emissive: color, emissiveIntensity: glow });
  const iron = <meshStandardMaterial {...shine(IRON)} metalness={0.65} roughness={0.4} />;
  return (
    // `dispose={null}`: the shapes outlive any one unicycle.
    <group position={[0, WHEEL_R, 0]} dispose={null}>
      <group ref={wheelRef}>
        <mesh geometry={geo.tyre} castShadow><meshStandardMaterial {...shine('#2b2624')} roughness={0.95} /></mesh>
        <mesh geometry={geo.rim} castShadow><meshStandardMaterial {...shine(WOOD)} roughness={0.7} /></mesh>
        <mesh geometry={geo.crank} castShadow>{iron}</mesh>
        <mesh geometry={geo.pedals} castShadow><meshStandardMaterial {...shine(DARK_WOOD)} roughness={0.9} /></mesh>
      </group>
      <mesh geometry={geo.frame} castShadow>{iron}</mesh>
      <mesh geometry={geo.seat} castShadow><meshStandardMaterial {...shine(PENNANT)} roughness={0.6} /></mesh>
    </group>
  );
}
