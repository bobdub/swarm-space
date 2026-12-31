/** EmberTabletWords — the song cut into the stone tablet by the gateway (`lib/brain/emberIsle/tabletWords.ts`). */
import { useCallback, useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { TABLET_VERSES } from '@/lib/brain/emberIsle/tabletWords';
import { useCanvasTexture } from './canvasTexture';
import { TABLET_FACE, tabletFace } from './emberIsleProps';

const W = 1536;
const H = Math.round((W * TABLET_FACE.height) / TABLET_FACE.width);
const LINES = TABLET_VERSES.flat();
/** Rows down the stone: each line one, and half a one between verses. */
const ROWS = LINES.length + (TABLET_VERSES.length - 1) / 2;

function carve(ctx: CanvasRenderingContext2D) {
  ctx.fillStyle = '#c9cec6';
  ctx.fillRect(0, 0, W, H);
  const row = (H * 0.94) / ROWS;
  const font = (px: number) => { ctx.font = `700 ${px}px Georgia, "Times New Roman", serif`; };
  let size = row * 0.7;
  font(size);
  size *= Math.min(1, (W * 0.94) / Math.max(...LINES.map((l) => ctx.measureText(l).width)));
  font(size);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  let y = H * 0.03 + row / 2;
  for (const verse of TABLET_VERSES) {
    for (const line of verse) {
      // A light lower edge makes the letters look cut in.
      ctx.fillStyle = '#eef1ea';
      ctx.fillText(line, W / 2 + 2, y + 3);
      ctx.fillStyle = '#2f3431';
      ctx.fillText(line, W / 2, y);
      y += row;
    }
    y += row / 2;
  }
}

export function EmberTabletWords({ matrix }: { matrix: THREE.Matrix4 }) {
  const face = useMemo(tabletFace, []);
  useEffect(() => () => face.dispose(), [face]);
  const words = useCanvasTexture(W, H, useCallback(carve, []));
  return (
    <mesh geometry={face} matrix={matrix} matrixAutoUpdate={false} receiveShadow>
      {/* It shows a little by itself, for the long nights. The stone behind is drawn nearer than it is (`makeInks`), so this is more so. */}
      <meshStandardMaterial map={words} emissiveMap={words} emissive="#ffffff" emissiveIntensity={0.3} roughness={0.9}
        polygonOffset polygonOffsetFactor={-10} polygonOffsetUnits={-40} />
    </mesh>
  );
}
