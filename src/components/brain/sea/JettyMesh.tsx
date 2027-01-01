/**
 * JettyMesh — a jetty's planks and piles, for the village's own and the
 * ones players build. Drawn in Earth-local coordinates (`EarthLocalGroup`),
 * placed once from its `DockSite`.
 */
import { Still, StillYard } from '@/components/brain/Still';
import { useMemo, useRef, type ReactNode } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { EARTH_RADIUS, getEarthPose, type Vec3 } from '@/lib/brain/earth';
import { groundElevationAt } from '@/lib/brain/groundHeight';
import {
  JETTY_PLANK_COLOR,
  JETTY_PLANK_T,
  JETTY_TOP,
  JETTY_WIDTH,
  starboardOf,
  travel,
  travelTangent,
  type DockSite,
} from '@/lib/brain/sea/dockSite';

const PLANK = JETTY_PLANK_COLOR;
const PILE = '#4a3420';
const SEGMENT_M = 3;
const PLANK_T = JETTY_PLANK_T;

/** World-from-local rotation for a frame with `up` and `forward` (−Z). */
export function frameQuat(up: Vec3, forward: Vec3): THREE.Quaternion {
  const u = new THREE.Vector3(...up).normalize();
  const f = new THREE.Vector3(...forward).normalize();
  const r = new THREE.Vector3().crossVectors(f, u).normalize(); // right = forward × up
  const back = f.clone().negate();
  const m = new THREE.Matrix4().makeBasis(r, u, back);
  return new THREE.Quaternion().setFromRotationMatrix(m);
}

export function at(n: Vec3, elevation: number): THREE.Vector3 {
  const r = EARTH_RADIUS + elevation;
  return new THREE.Vector3(n[0] * r, n[1] * r, n[2] * r);
}

interface JettyPiece {
  position: THREE.Vector3;
  quaternion: THREE.Quaternion;
  length: number;
}

interface Pile {
  position: THREE.Vector3;
  quaternion: THREE.Quaternion;
  height: number;
}

function buildJetty(site: DockSite): { planks: JettyPiece[]; piles: Pile[] } {
  const planks: JettyPiece[] = [];
  const piles: Pile[] = [];
  const count = Math.max(1, Math.ceil(site.jettyLength / SEGMENT_M));
  const step = site.jettyLength / count;
  for (let i = 0; i < count; i++) {
    const mid = (i + 0.5) * step;
    const n = travel(site.jettyStart, site.jettyDir, mid);
    const t = travelTangent(site.jettyStart, site.jettyDir, mid);
    planks.push({
      position: at(n, JETTY_TOP - PLANK_T / 2),
      quaternion: frameQuat(n, t),
      length: step + 0.02,
    });
  }
  for (let i = 0; i <= count; i++) {
    const along = i * step;
    const n = travel(site.jettyStart, site.jettyDir, along);
    const t = travelTangent(site.jettyStart, site.jettyDir, along);
    const side = starboardOf(n, t);
    for (const s of [1, -1]) {
      const pn = travel(n, side, (s * (JETTY_WIDTH / 2 - 0.12)));
      const floor = groundElevationAt(pn);
      const top = JETTY_TOP + 0.35; // posts stand a little proud of the planks
      if (floor >= JETTY_TOP - 0.05) continue; // on dry land: no pile needed
      const height = top - floor;
      piles.push({ position: at(pn, floor + height / 2), quaternion: frameQuat(pn, t), height });
    }
  }
  return { planks, piles };
}

/** A group that follows the planet's centre and spin every frame. */
export function EarthLocalGroup({ children }: { children: ReactNode }) {
  const ref = useRef<THREE.Group>(null);
  useFrame(() => {
    const pose = getEarthPose();
    ref.current?.position.set(pose.center[0], pose.center[1], pose.center[2]);
    ref.current?.quaternion.set(pose.spinQuat[0], pose.spinQuat[1], pose.spinQuat[2], pose.spinQuat[3]);
  });
  return <group ref={ref}>{children}</group>;
}

export function JettyMesh({ site, ghost = false }: { site: DockSite; ghost?: boolean }) {
  const jetty = useMemo(() => buildJetty(site), [site]);
  const see = ghost ? { transparent: true, opacity: 0.55, emissive: '#c89a5a', emissiveIntensity: 0.4 } : null;
  return (
    <StillYard><Still of={site}>
      {jetty.planks.map((p, i) => (
        <mesh key={`plank-${i}`} position={p.position} quaternion={p.quaternion} receiveShadow castShadow={!ghost}>
          <boxGeometry args={[JETTY_WIDTH, PLANK_T, p.length]} />
          <meshStandardMaterial color={PLANK} roughness={0.92} {...see} />
        </mesh>
      ))}
      {jetty.piles.map((p, i) => (
        <mesh key={`pile-${i}`} position={p.position} quaternion={p.quaternion}>
          <cylinderGeometry args={[0.11, 0.13, p.height, 8]} />
          <meshStandardMaterial color={PILE} roughness={0.95} {...see} />
        </mesh>
      ))}
    </Still></StillYard>
  );
}
