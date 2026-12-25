/**
 * The two pictures the Auto-test draws: a small spinning globe, and the
 * Brain's own ground, sea, sky and plants seen from the village. The second
 * uses the Brain's real scene parts with no player, room or placed pieces, so
 * nobody in the Brain sees a test running.
 */
import { useEffect, useMemo, useRef } from 'react';
import { Canvas, useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { BrainCanvasBoundary } from '@/components/brain/BrainCanvasBoundary';
import { CelestialLight } from '@/components/brain/CelestialLight';
import { EarthBody } from '@/components/brain/EarthBody';
import { NatureLayer } from '@/components/brain/nature/NatureLayer';
import { StarField } from '@/components/brain/StarField';
import { SurfaceTree } from '@/components/brain/SurfaceTree';
import { getEarthPose, getEarthSpawnTransform } from '@/lib/brain/earth';

const VILLAGE = 'swarm-shared-village';
/** Frames drawn before the scene counts as up. */
const FIRST_FRAMES = 3;

export interface AutoTestSceneProps {
  kind: 'spinner' | 'world';
  onReady: () => void;
}

function ReportFirstFrames({ onReady }: { onReady: () => void }) {
  const left = useRef(FIRST_FRAMES);
  useFrame(() => {
    if (left.current <= 0) return;
    left.current -= 1;
    if (left.current === 0) onReady();
  });
  return null;
}

function SpinningGlobe() {
  const ref = useRef<THREE.Mesh>(null);
  useFrame((_, dt) => { if (ref.current) ref.current.rotation.y += dt * 1.2; });
  return (
    <mesh ref={ref}>
      <icosahedronGeometry args={[1.4, 3]} />
      <meshStandardMaterial color="hsl(174, 59%, 56%)" wireframe />
    </mesh>
  );
}

/** Stands the camera in the village, and keeps it there as the Earth moves. */
function VillageCamera() {
  const basis = useMemo(() => new THREE.Matrix4(), []);
  useFrame(({ camera }) => {
    const { eyePos, up, forward, right } = getEarthSpawnTransform(VILLAGE, getEarthPose());
    camera.position.set(eyePos[0], eyePos[1], eyePos[2]);
    basis.makeBasis(
      new THREE.Vector3(...right),
      new THREE.Vector3(...up),
      new THREE.Vector3(-forward[0], -forward[1], -forward[2]),
    );
    camera.quaternion.setFromRotationMatrix(basis);
  }, -1);
  return null;
}

function World() {
  return (
    <>
      <color attach="background" args={['#05060f']} />
      <VillageCamera />
      <StarField />
      <CelestialLight />
      <ambientLight intensity={0.4} />
      <EarthBody />
      <SurfaceTree anchorPeerId={VILLAGE} />
      <NatureLayer anchorPeerId={VILLAGE} />
    </>
  );
}

export default function AutoTestScene({ kind, onReady }: AutoTestSceneProps) {
  const world = kind === 'world';
  // Drawn at the window's real size and only shown small, because the cost
  // of the Brain is mostly in how many pixels it fills.
  const size = useMemo(() => (world
    ? { width: window.innerWidth, height: window.innerHeight }
    : { width: 320, height: 180 }), [world]);
  const box = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!box.current || !inner.current) return;
    const { clientWidth, clientHeight } = box.current;
    const scale = Math.max(clientWidth / size.width, clientHeight / size.height);
    inner.current.style.transform = `translate(-50%, -50%) scale(${scale})`;
  }, [size]);

  return (
    <div ref={box} aria-hidden className="pointer-events-none relative h-32 w-full overflow-hidden rounded-xl bg-black">
      <div ref={inner} className="absolute left-1/2 top-1/2" style={size}>
        <BrainCanvasBoundary fallback={null}>
          <Canvas
            dpr={world ? [1, 1.5] : 1}
            resize={{ offsetSize: true }}
            shadows={world ? 'percentage' : false}
            camera={world ? { fov: 60, near: 0.1, far: 160_000 } : { position: [0, 0, 4] }}
          >
            {world ? <World /> : <><ambientLight intensity={1.2} /><SpinningGlobe /></>}
            <ReportFirstFrames onReady={onReady} />
          </Canvas>
        </BrainCanvasBoundary>
      </div>
    </div>
  );
}
