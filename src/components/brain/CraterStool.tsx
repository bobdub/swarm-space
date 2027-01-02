/** CraterStool — the stool beside the volcano's vent (`lib/brain/craterStool.ts`), the same one as in the houses of Ember's Brew. */
import { useMemo } from 'react';
import type * as THREE from 'three';
import { EarthLocalGroup, at, frameQuat } from '@/components/brain/sea/JettyMesh';
import { craterStool } from '@/lib/brain/craterStool';
import { getCraterCarve } from '@/lib/brain/craterCarve';
import type { Vec3 } from '@/lib/brain/earth';
import { stoolParts } from './emberHouseParts';
import { mergeParts } from './emberIsleProps';

/** The ground slopes, so its foot goes on this far down (m). */
const FOOT_DEPTH_M = 0.15;

let shared: THREE.BufferGeometry | null = null;

export function CraterStool() {
  const geometry = useMemo(() => (shared ??= mergeParts(stoolParts(FOOT_DEPTH_M))), []);
  const { position, quaternion } = useMemo(() => {
    const { normal, floor } = craterStool(), vent = getCraterCarve().center;
    return { position: at(normal, floor), quaternion: frameQuat(normal, vent.map((v, i) => v - normal[i]) as Vec3) };
  }, []);
  return (
    <EarthLocalGroup>
      {/* The geometry is shared and kept for the next visit. */}
      <mesh geometry={geometry} position={position} quaternion={quaternion} castShadow receiveShadow dispose={null}>
        <meshStandardMaterial vertexColors roughness={0.9} />
      </mesh>
    </EarthLocalGroup>
  );
}
