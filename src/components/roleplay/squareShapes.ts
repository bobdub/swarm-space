import * as THREE from 'three';
import { SQUARE_COLUMNS, SQUARE_ROWS, type Square } from '@/lib/roleplay/squares';

const WIDTH = (Math.PI * 2) / SQUARE_COLUMNS;
const HEIGHT = Math.PI / SQUARE_ROWS;

/** A square's piece of the globe. */
export function squareGeometry({ row, column }: Square, radius: number): THREE.BufferGeometry {
  // Three.js measures a sphere's angles down from its top, and round from -x towards +z.
  return new THREE.SphereGeometry(radius, 8, 8, column * WIDTH + Math.PI / 2, WIDTH, (SQUARE_ROWS - 1 - row) * HEIGHT, HEIGHT);
}

/** An upright picture lying in the middle of a square. */
export function pictureGeometry({ row, column }: Square): THREE.BufferGeometry {
  // The squares at the poles run to a point; their picture lies toward the wide end.
  const middle = (row + 0.5) * HEIGHT - Math.PI / 2;
  const lat = row === 0 || row === SQUARE_ROWS - 1 ? middle * 0.92 : middle;
  const lon = (column + 0.5) * WIDTH;
  const size = 0.8 * Math.min(HEIGHT, WIDTH * Math.cos(lat));
  return new THREE.PlaneGeometry(size, size).translate(0, 0, 1.006).rotateX(-lat).rotateY(lon);
}
