/**
 * Gallery — the pictures in the frames on The Raven's walls, each with its
 * name on a plate. They are fetched when you come near her and let go when you
 * leave, so nobody pays for them from across the world. Like everything else
 * aboard they dim when her power is gone.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { PICTURES, PICTURE_ASPECT, PLATE_DROP_M, type Picture } from '@/lib/raven/ship/gallery';
import { lamps } from './GaugeBoard';
import { Sign } from './RavenShip';

/** Metres from the middle of the ship: the pictures come in at the first and go at the second. */
const NEAR_M = 32;
const FAR_M = 45;
const LOOK_S = 0.5;
/** Paint, not a lit screen. */
const PAINT = 0.88;

export function Gallery() {
  const ref = useRef<THREE.Group>(null);
  const [near, setNear] = useState(false);
  const seen = useMemo(() => ({ next: 0, at: new THREE.Vector3() }), []);
  useFrame(({ camera, clock }) => {
    const t = clock.getElapsedTime();
    if (!ref.current || t < seen.next) return;
    seen.next = t + LOOK_S;
    const away = ref.current.getWorldPosition(seen.at).distanceTo(camera.position);
    setNear((was) => away < (was ? FAR_M : NEAR_M));
  });
  return (
    <group ref={ref} name="gallery">
      {near && PICTURES.map((p) => <Hung key={p.id} picture={p} />)}
    </group>
  );
}

function Hung({ picture: { src, title, x, y, z, turn, width } }: { picture: Picture }) {
  const [map, setMap] = useState<THREE.Texture | null>(null);
  const paint = useRef<THREE.MeshBasicMaterial>(null);
  useEffect(() => {
    let gone = false;
    const texture = new THREE.TextureLoader().load(src, () => !gone && setMap(texture), undefined, () => console.warn('[raven] A picture did not load', src));
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 4;
    return () => {
      gone = true;
      texture.dispose();
    };
  }, [src]);
  useFrame(() => paint.current?.color.setScalar(PAINT * lamps.value));
  const height = width / PICTURE_ASPECT;
  return (
    <group position={[x, y, z]} rotation-y={turn}>
      {map && (
        <mesh position={[0, 0, 0.06]}>
          <planeGeometry args={[width, height]} />
          <meshBasicMaterial ref={paint} map={map} toneMapped={false} />
        </mesh>
      )}
      <Sign text={title} at={[0, -height / 2 - PLATE_DROP_M, 0.02]} width={Math.min(0.7, width * 0.45)} />
    </group>
  );
}
