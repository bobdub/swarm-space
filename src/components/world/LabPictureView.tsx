/**
 * LabPictureView — a Lab picture, framed on a wall (`HungPicture`) or as a
 * small preview in a panel (`LabPictureThumb`). Both paint the same strokes.
 */
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { drawPicture, hungSize, type LabPicture } from '@/lib/world/labPicture';

const FRAME_M = 0.05;
/** Where the middle of a picture hangs, metres above the floor. */
const EYE_M = 1.55;

/** Faces +z, its back against z = 0, the floor at y = 0. */
export function HungPicture({ picture, wallWidth, wallHeight }: {
  picture: LabPicture; wallWidth: number; wallHeight: number;
}) {
  const texture = useMemo(() => {
    const canvas = document.createElement('canvas');
    const k = 768 / Math.max(picture.w, picture.h);
    canvas.width = Math.round(picture.w * k);
    canvas.height = Math.round(picture.h * k);
    const ctx = canvas.getContext('2d');
    if (ctx) drawPicture(ctx, picture);
    const t = new THREE.CanvasTexture(canvas);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    return t;
  }, [picture]);
  useEffect(() => () => texture.dispose(), [texture]);
  const { width, height } = hungSize(picture, wallWidth - 0.2, wallHeight - 0.4);
  const y = Math.min(Math.max(EYE_M, height / 2 + 0.2), Math.max(wallHeight - height / 2 - 0.15, wallHeight / 2));
  return (
    <group position={[0, y, 0]}>
      <mesh position={[0, 0, 0.02]} castShadow>
        <boxGeometry args={[width + FRAME_M * 2, height + FRAME_M * 2, 0.04]} />
        <meshStandardMaterial color="#5a3a22" emissive="#5a3a22" emissiveIntensity={0.25} roughness={0.7} />
      </mesh>
      <mesh position={[0, 0, 0.045]}>
        <planeGeometry args={[width, height]} />
        {/* A little of its own light, so it reads indoors and at night. */}
        <meshStandardMaterial map={texture} emissive="#ffffff" emissiveMap={texture} emissiveIntensity={0.35} roughness={0.9} />
      </mesh>
    </group>
  );
}

export function LabPictureThumb({ picture, className, size = 160 }: { picture: LabPicture; className?: string; size?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const ctx = ref.current?.getContext('2d');
    if (ctx) drawPicture(ctx, picture);
  }, [picture]);
  const k = size / Math.max(picture.w, picture.h);
  return (
    <canvas
      ref={ref}
      width={Math.round(picture.w * k)}
      height={Math.round(picture.h * k)}
      aria-hidden="true"
      className={className}
    />
  );
}
