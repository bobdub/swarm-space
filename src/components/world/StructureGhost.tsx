/**
 * StructureGhost — the see-through outline of a house, bar or jetty while
 * it is being placed or waits to be built. Drawn in the block frame
 * (+x = the building's left, +z = towards its back wall), so it lies
 * exactly where the finished building will.
 */
import { useMemo } from 'react';
import * as THREE from 'three';
import type { Vec3 } from '@/lib/brain/earth';
import { dirToScene, type LandWorldId } from '@/lib/brain/worldGround';
import { getPrefab } from '@/lib/brain/prefabHouseCatalog';
import { buildingShape, wallBoxes } from '@/lib/world/structureShape';
import { structureFrame, type StructureFrame } from '@/lib/world/structureFrame';

/** Turn `obj` the way a structure at `dir` of a world with `yaw` stands right now. */
export function orientStructure(obj: THREE.Object3D, dir: Vec3, yaw: number, world: LandWorldId = 'earth'): void {
  orientSite(obj, structureFrame(dir, yaw, world));
}

/** Turn `obj` the way its site lies right now. */
export function orientSite(obj: THREE.Object3D, frame: StructureFrame): void {
  const { normal, forward, world = 'earth' } = frame;
  const up = new THREE.Vector3(...dirToScene(normal, world)).normalize();
  const fwd = new THREE.Vector3(...dirToScene(forward, world)).normalize();
  const left = new THREE.Vector3().crossVectors(up, fwd);
  obj.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(left, up, fwd));
}

export function StructureGhost({ prefabId, ok = true, opacity = 0.45 }: { prefabId: string; ok?: boolean; opacity?: number }) {
  const prefab = getPrefab(prefabId);
  const shape = buildingShape(prefabId);
  const walls = useMemo(() => (shape ? wallBoxes(shape) : []), [shape]);
  if (!prefab) return null;
  const color = ok ? prefab.color : '#ef4444';
  const mat = (
    <meshStandardMaterial color={color} emissive={color} emissiveIntensity={0.35} transparent opacity={opacity} depthWrite={false} />
  );
  if (!shape) {
    // A jetty: planks with an arrow head towards the water.
    return (
      <group>
        <mesh position={[0, 0.5, 0]}><boxGeometry args={[prefab.width, 0.18, prefab.depth]} />{mat}</mesh>
        <mesh position={[0, 0.5, prefab.depth / 2 + 0.7]} rotation={[Math.PI / 2, 0, 0]}>
          <coneGeometry args={[0.9, 1.4, 4]} />{mat}
        </mesh>
      </group>
    );
  }
  return (
    <group>
      {walls.map((b, i) => (
        <mesh key={i} position={[-(b.r0 + b.r1) / 2, b.top / 2, (b.f0 + b.f1) / 2]}>
          <boxGeometry args={[b.r1 - b.r0, b.top, b.f1 - b.f0]} />{mat}
        </mesh>
      ))}
      <mesh position={[0, shape.wallH + 0.1, 0]}>
        <boxGeometry args={[shape.halfW * 2, 0.2, shape.halfD * 2]} />{mat}
      </mesh>
      {/* A pale mat on the ground marks the door. */}
      <mesh position={[0, 0.06, -shape.halfD - 0.6]}>
        <boxGeometry args={[shape.doorHalf * 2, 0.08, 1.1]} />
        <meshBasicMaterial color="#fde68a" transparent opacity={0.8} />
      </mesh>
    </group>
  );
}
