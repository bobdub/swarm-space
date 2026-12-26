import { useEffect, useMemo } from 'react';
import * as THREE from 'three';

/** A texture drawn in code, drawn again when `draw` changes. */
export function useCanvasTexture(width: number, height: number, draw: (ctx: CanvasRenderingContext2D) => void) {
  const { canvas, texture } = useMemo(() => {
    const c = document.createElement('canvas');
    c.width = width;
    c.height = height;
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    return { canvas: c, texture: t };
  }, [width, height]);
  useEffect(() => () => texture.dispose(), [texture]);
  useEffect(() => {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    draw(ctx);
    texture.needsUpdate = true;
  }, [canvas, texture, draw]);
  return texture;
}

/** One line of text around `x`, smaller when it would be wider than `max`. */
export function fitText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, size: number, max: number) {
  let px = size;
  do { ctx.font = `800 ${px}px system-ui, sans-serif`; px -= 2; } while (ctx.measureText(text).width > max && px > 18);
  ctx.fillText(text, x, y, max);
}
