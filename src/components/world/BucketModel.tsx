/**
 * BucketModel — the Wooden Bucket: tapered oak staves with an open top, two
 * iron hoops and a wire handle. It stands on its base at the origin, +Y up,
 * in metres. One model for the bucket in hand (`HeldToolMesh`), on the
 * ground (`UserPlacementsLayer`), as a placing or building ghost, and
 * carried by a villager (`NpcSwarmLayer`).
 */
import { useMemo } from 'react';
import * as THREE from 'three';

export const BUCKET_H = 0.28;
const TOP_R = 0.15;
const BASE_R = 0.11;
const WALL = 0.014;
const FLOOR_Y = 0.03;
const STAVES = 14;
const HANDLE_R = TOP_R + 0.004;
const EAR_Y = BUCKET_H - 0.025;
/** Top of the raised handle, where a hand holds it. */
export const BUCKET_GRIP_Y = EAR_Y + HANDLE_R;

const STAVE_TINTS = ['#a9743f', '#96632f', '#b5804a', '#9d6a36', '#8c5b2b'];

export function isBucket(prefabId: string | null | undefined): boolean {
  return !!prefabId && prefabId.startsWith('tool_bucket');
}

function outerRadius(y: number): number {
  return BASE_R + (TOP_R - BASE_R) * (y / BUCKET_H);
}

/** The staves: outside, rim, inside and floor, each stave its own shade. */
function buildStaves(): THREE.BufferGeometry {
  const profile = [
    new THREE.Vector2(0, 0),
    new THREE.Vector2(BASE_R, 0),
    new THREE.Vector2(TOP_R, BUCKET_H),
    new THREE.Vector2(TOP_R - WALL, BUCKET_H),
    new THREE.Vector2(outerRadius(FLOOR_Y) - WALL, FLOOR_Y),
    new THREE.Vector2(0, FLOOR_Y),
  ];
  const lathe = new THREE.LatheGeometry(profile, STAVES);
  const g = lathe.toNonIndexed();
  lathe.dispose();
  g.computeVertexNormals();
  const trisPerStave = (profile.length - 1) * 2;
  const count = g.getAttribute('position').count;
  const colors = new Float32Array(count * 3);
  const tint = new THREE.Color();
  for (let i = 0; i < count; i++) {
    const tri = Math.floor(i / 3);
    const stave = Math.floor(tri / trisPerStave);
    const face = Math.floor((tri % trisPerStave) / 2);
    tint.set(STAVE_TINTS[(stave * 3) % STAVE_TINTS.length]);
    // The inside and the floor sit in shade.
    if (face >= 3) tint.multiplyScalar(0.6);
    colors.set([tint.r, tint.g, tint.b], i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return g;
}

function buildHoop(y: number): THREE.BufferGeometry {
  const h = 0.022;
  const g = new THREE.CylinderGeometry(outerRadius(y + h) + 0.003, outerRadius(y) + 0.003, h, STAVES, 1, true);
  g.translate(0, y + h / 2, 0);
  return g;
}

interface BucketGeometry {
  staves: THREE.BufferGeometry;
  hoops: THREE.BufferGeometry[];
  handle: THREE.BufferGeometry;
  grip: THREE.BufferGeometry;
}

let shared: BucketGeometry | null = null;

/** Built once and shared by every bucket in the world, so never disposed. */
function bucketGeometry(): BucketGeometry {
  shared ??= {
    staves: buildStaves(),
    hoops: [buildHoop(0.05), buildHoop(0.2)],
    handle: new THREE.TorusGeometry(HANDLE_R, 0.005, 6, 24, Math.PI),
    grip: new THREE.CylinderGeometry(0.012, 0.012, 0.09, 10),
  };
  return shared;
}

interface BucketModelProps {
  /** Handle up, as when carried; otherwise it lies against the side. */
  raised?: boolean;
  /** Below 1 the bucket is drawn as a see-through ghost. */
  opacity?: number;
  /** Glow, for the bucket that is picked. */
  glow?: number;
}

export function BucketModel({ raised = false, opacity = 1, glow = 0 }: BucketModelProps) {
  const geo = useMemo(bucketGeometry, []);
  const ghost = opacity < 1;
  const see = { transparent: ghost, opacity, depthWrite: !ghost };
  const iron = <meshStandardMaterial color="#5d636b" metalness={0.65} roughness={0.45} side={THREE.DoubleSide} {...see} />;
  return (
    // `dispose={null}`: the shapes outlive any one bucket.
    <group dispose={null}>
      <mesh geometry={geo.staves} castShadow receiveShadow>
        <meshStandardMaterial vertexColors flatShading roughness={0.85} emissive="#b5804a" emissiveIntensity={glow} {...see} />
      </mesh>
      {geo.hoops.map((hoop, i) => <mesh key={i} geometry={hoop} castShadow>{iron}</mesh>)}
      {/* Folded, the handle rests just outside the rim. */}
      <group position={[0, EAR_Y, 0]} rotation={[raised ? 0 : 1.95, 0, 0]}>
        <mesh geometry={geo.handle} castShadow>{iron}</mesh>
        <mesh geometry={geo.grip} position={[0, HANDLE_R, 0]} rotation={[0, 0, Math.PI / 2]} castShadow>
          <meshStandardMaterial color="#6b4527" roughness={0.9} {...see} />
        </mesh>
      </group>
    </group>
  );
}
