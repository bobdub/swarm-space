/** EmberGraveWords — who lies in each grave of Ember's Brew, and the words the story says over them (`emberIslePlan.ts`). */
import { useCallback, useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { EMBER_PROPS, type EmberProp } from '@/lib/brain/emberIsle/emberIslePlan';
import { useCanvasTexture } from './canvasTexture';
import { BOARD_NUDGE, GRAVE_FACE } from './emberIsleProps';

const GRAVES = EMBER_PROPS.filter((p) => p.kind === 'grave');
const W = 768;
const H = Math.round((W * GRAVE_FACE.height) / GRAVE_FACE.width);

function cut(ctx: CanvasRenderingContext2D, { name, words = [] }: EmberProp) {
  ctx.fillStyle = '#858b87';
  ctx.fillRect(0, 0, W, H);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const line = (text: string, y: number, size: number, style: string) => {
    let px = size;
    do ctx.font = `${style} ${px}px Georgia, "Times New Roman", serif`; while (ctx.measureText(text).width > W * 0.95 && (px -= 1) > 12);
    // A light lower edge makes the letters look cut in.
    ctx.fillStyle = '#b4bab5';
    ctx.fillText(text, W / 2 + 2, y + 3);
    ctx.fillStyle = '#1b2022';
    ctx.fillText(text, W / 2, y);
  };
  line(name!, words.length ? H * 0.22 : H * 0.42, H * 0.3, 'bold');
  words.forEach((w, i) => line(w, H * (words.length > 2 ? 0.5 + i * 0.165 : 0.56 + i * 0.2), H * 0.14, 'bold'));
}

export function EmberGraveWords({ place }: { place: (grave: EmberProp) => THREE.Matrix4 }) {
  const faces = useMemo(() => mergeGeometries(GRAVES.map((grave, row) => {
    const g = new THREE.PlaneGeometry(GRAVE_FACE.width, GRAVE_FACE.height).translate(0, GRAVE_FACE.y, GRAVE_FACE.z).applyMatrix4(place(grave));
    const uv = g.getAttribute('uv');
    for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - (row + 1 - uv.getY(i)) / GRAVES.length);
    return g;
  }))!, [place]);
  useEffect(() => () => faces.dispose(), [faces]);
  const words = useCanvasTexture(W, H * GRAVES.length, useCallback((ctx) => GRAVES.forEach((grave, row) => {
    ctx.save();
    ctx.translate(0, row * H);
    cut(ctx, grave);
    ctx.restore();
  }), []));
  return (
    <mesh geometry={faces} receiveShadow>
      <meshStandardMaterial map={words} emissiveMap={words} emissive="#ffffff" emissiveIntensity={0.35} roughness={0.9}
        polygonOffset polygonOffsetFactor={BOARD_NUDGE.factor} polygonOffsetUnits={BOARD_NUDGE.units} />
    </mesh>
  );
}
