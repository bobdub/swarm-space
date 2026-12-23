/**
 * NameSign — a bar's own name painted on a timber board. The letters are a
 * canvas texture, so every player sees them without a font download. The
 * board faces local +Z, its middle at the origin.
 */
import { useEffect, useMemo } from 'react';
import * as THREE from 'three';

const PX_W = 1024;

/** Draw `text` as large as fits, on one line or two. Returns the lines used. */
export function paintSign(ctx: CanvasRenderingContext2D, w: number, h: number, text: string): string[] {
  ctx.fillStyle = '#2b1a10';
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = '#c8963e';
  ctx.lineWidth = h * 0.04;
  ctx.strokeRect(h * 0.06, h * 0.06, w - h * 0.12, h - h * 0.12);
  const fit = (lines: string[]) => {
    let size = (h * 0.62) / lines.length;
    ctx.font = `700 ${size}px Georgia, "Times New Roman", serif`;
    const widest = Math.max(...lines.map((l) => ctx.measureText(l).width));
    size *= Math.min(1, (w * 0.88) / Math.max(1, widest));
    return size;
  };
  const words = text.split(' ');
  let lines = [text];
  let size = fit(lines);
  for (let i = 1; i < words.length; i++) {
    const two = [words.slice(0, i).join(' '), words.slice(i).join(' ')];
    const s = fit(two);
    if (s > size) { size = s; lines = two; }
  }
  ctx.font = `700 ${size}px Georgia, "Times New Roman", serif`;
  ctx.fillStyle = '#ffd98a';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  lines.forEach((l, i) => ctx.fillText(l, w / 2, h / 2 + (i - (lines.length - 1) / 2) * size * 1.12));
  return lines;
}

export function NameSign({ text, width, height }: { text: string; width: number; height: number }) {
  const texture = useMemo(() => {
    const canvas = document.createElement('canvas');
    canvas.width = PX_W;
    canvas.height = Math.round((PX_W * height) / width);
    const ctx = canvas.getContext('2d');
    if (ctx) paintSign(ctx, canvas.width, canvas.height, text);
    const t = new THREE.CanvasTexture(canvas);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    return t;
  }, [text, width, height]);
  useEffect(() => () => texture.dispose(), [texture]);
  return (
    <group>
      <mesh castShadow>
        <boxGeometry args={[width + 0.08, height + 0.08, 0.08]} />
        <meshStandardMaterial color="#3b2412" roughness={0.8} />
      </mesh>
      <mesh position={[0, 0, 0.042]}>
        <planeGeometry args={[width, height]} />
        <meshStandardMaterial map={texture} emissiveMap={texture} emissive="#ffffff" emissiveIntensity={0.45} roughness={0.7} />
      </mesh>
    </group>
  );
}
