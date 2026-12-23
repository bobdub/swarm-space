import * as THREE from 'three';
import type { Globe } from './globe';

/** One mesh of a globe keeping every `step`th corner. */
export function globeGeometry(globe: Globe, step: number): THREE.BufferGeometry {
  const cols = globe.round / step;
  const rows = globe.rows / step;
  const position = new Float32Array((cols + 1) * (rows + 1) * 3);
  for (let row = 0, i = 0; row <= rows; row++) {
    for (let col = 0; col <= cols; col++, i += 3) {
      const n = globe.corner(col * step, row * step);
      const r = globe.radius + globe.cornerHeight(col * step, row * step);
      position[i] = n[0] * r;
      position[i + 1] = n[1] * r;
      position[i + 2] = n[2] * r;
    }
  }
  const index: number[] = [];
  const at = (col: number, row: number) => row * (cols + 1) + col;
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      // The same cut as `groundAt`: from the corner nearest the pole to the one opposite.
      if (row < rows - 1) index.push(at(col, row), at(col + 1, row + 1), at(col, row + 1));
      if (row > 0) index.push(at(col, row), at(col + 1, row), at(col + 1, row + 1));
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(position, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  // The first and last columns are the same place: light them alike.
  const normal = g.getAttribute('normal') as THREE.BufferAttribute;
  const v = new THREE.Vector3();
  const w = new THREE.Vector3();
  for (let row = 0; row <= rows; row++) {
    v.fromBufferAttribute(normal, at(0, row)).add(w.fromBufferAttribute(normal, at(cols, row))).normalize();
    normal.setXYZ(at(0, row), v.x, v.y, v.z);
    normal.setXYZ(at(cols, row), v.x, v.y, v.z);
  }
  g.computeBoundingSphere();
  return g;
}
