import { useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import * as THREE from 'three';
import { Lamp } from '@/components/brain/Lamp';
import { getEarthPose } from '@/lib/brain/earth';
import { resolvePortalWorldPos } from '@/lib/brain/portalPlacement';

interface Props {
  /** Earth-local (co-rotating) position. The portal travels with the spinning planet. */
  localPos?: [number, number, number];
  /** World-space fallback for legacy portals stored before localPos existed. */
  worldPos?: [number, number, number];
  label: string;
}

/**
 * Upright doorway portal. Stands tangent to the Earth surface so the player
 * sees a vertical ring at eye level instead of a horizontal disc on the floor.
 * Re-orients every frame against the live Earth pose so the portal travels
 * with the rotating planet (the player rides the same co-rotating frame).
 */
export function PortalDefect({ localPos, worldPos, label }: Props) {
  const groupRef = useRef<THREE.Group>(null);
  const ringRef = useRef<THREE.Mesh>(null);
  const tmpPos = useRef(new THREE.Vector3());
  const tmpQuat = useRef(new THREE.Quaternion());
  const tmpUp = useRef(new THREE.Vector3());
  useFrame(({ clock }) => {
    if (ringRef.current) ringRef.current.rotation.y = clock.elapsedTime * 0.6;
    const g = groupRef.current;
    if (!g) return;
    const pose = getEarthPose();
    // Resolve world position on the visible (land-lifted) ground.
    if (!localPos && !worldPos) return;
    const p = resolvePortalWorldPos({ localPos, pos: worldPos ?? [0, 0, 0] }, pose);
    tmpPos.current.set(p[0], p[1], p[2]);
    g.position.copy(tmpPos.current);
    // Orient: doorway's local +Y aligned with the surface normal at this point.
    tmpUp.current.set(
      tmpPos.current.x - pose.center[0],
      tmpPos.current.y - pose.center[1],
      tmpPos.current.z - pose.center[2],
    ).normalize();
    tmpQuat.current.setFromUnitVectors(new THREE.Vector3(0, 1, 0), tmpUp.current);
    g.quaternion.copy(tmpQuat.current);
  });

  // Geometry: vertical doorway 2 m tall, 1.4 m wide. Local +Y == surface normal,
  // so we lift the door so its base sits on the surface (group origin = base).
  return (
    <group ref={groupRef}>
      {/* Ring frame, vertical: rotated so the torus stands like a doorway */}
      <mesh ref={ringRef} position={[0, 1.0, 0]}>
        <torusGeometry args={[0.95, 0.08, 12, 48]} />
        <meshStandardMaterial
          color="hsl(180, 90%, 60%)"
          emissive="hsl(180, 90%, 60%)"
          emissiveIntensity={1.8}
        />
      </mesh>
      {/* Membrane — vertical disc inside the ring */}
      <mesh position={[0, 1.0, 0]}>
        <circleGeometry args={[0.9, 48]} />
        <meshBasicMaterial
          color="hsl(265, 90%, 45%)"
          transparent
          opacity={0.55}
          side={THREE.DoubleSide}
        />
      </mesh>
      {/* Glow so it reads from a distance even on a 360px viewport */}
      <Lamp color="hsl(180, 100%, 60%)" intensity={3} distance={12} position={[0, 1.0, 0]} />
      <Html position={[0, 2.3, 0]} center distanceFactor={10}>
        <div
          style={{
            padding: '4px 10px',
            borderRadius: 999,
            background: 'hsla(220,50%,10%,0.82)',
            border: '1px solid hsla(180,90%,60%,0.45)',
            color: 'hsl(180, 90%, 85%)',
            fontSize: 12,
            fontWeight: 700,
            whiteSpace: 'nowrap',
            pointerEvents: 'none',
          }}
        >
          {label}
        </div>
      </Html>
    </group>
  );
}
