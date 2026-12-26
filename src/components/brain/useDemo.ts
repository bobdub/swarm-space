import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import type * as THREE from 'three';
import { useCanvasTexture } from './canvasTexture';

const FRAME_S = 1 / 10;

/** A machine's screen that plays by itself, ten pictures a second. */
export function useDemo(width: number, height: number, demo: () => (ctx: CanvasRenderingContext2D, step: number) => void): THREE.Texture {
  const draw = useMemo(demo, [demo]);
  const texture = useCanvasTexture(width, height, useMemo(() => (ctx) => draw(ctx, 0), [draw]));
  const time = useRef({ step: 0, wait: 0 });
  useFrame((_, dt) => {
    const now = time.current;
    now.wait += dt;
    if (now.wait < FRAME_S) return;
    now.wait = 0;
    now.step += 1;
    const ctx = (texture.image as HTMLCanvasElement).getContext('2d');
    if (!ctx) return;
    draw(ctx, now.step);
    texture.needsUpdate = true;
  });
  return texture;
}
