/**
 * A real web player on a screen in the world: the frame lies on the page
 * *behind* the canvas, and the screen's plane clears a window in the canvas to
 * it, so walls and people in front of the screen cover the film as they should.
 */
import { useEffect } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';

/** The frame's own size in CSS pixels, laid onto the plane in the world. */
export const CSS_W = 1280;
export const CSS_H = 720;
/** The scale that fits the frame to a screen this wide (m). Drei's transformed Html draws 40 CSS px per world unit. */
export const filmScale = (width: number): number => (width * 40) / CSS_W;

/**
 * Clears a window in the canvas (colour and alpha zero) and keeps its depth.
 * A shader, because three writes alpha 1 for any opaque built-in material.
 */
export const CUTOUT = new THREE.ShaderMaterial({
  vertexShader: 'void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: 'void main() { gl_FragColor = vec4(0.0); }',
  blending: THREE.NoBlending,
});

/**
 * While a film is on, the canvas sits one layer above it and lets clicks
 * through. World clicks listen on the canvas's parent, so they still land.
 * Checked every frame because any other in-world label that mounts resets
 * these styles (drei's Html does so on every mount).
 */
export function CanvasAboveFilm() {
  const canvas = useThree((s) => s.gl.domElement);
  useFrame(() => {
    const { style } = canvas;
    if (style.zIndex !== '1') style.zIndex = '1';
    if (style.position !== 'relative') style.position = 'relative';
    if (style.pointerEvents !== 'none') style.pointerEvents = 'none';
  });
  useEffect(() => () => {
    canvas.style.zIndex = '';
    canvas.style.position = '';
    canvas.style.pointerEvents = '';
  }, [canvas]);
  return null;
}
