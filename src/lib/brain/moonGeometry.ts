import * as THREE from 'three';
import { MOON_RADIUS } from './earth';
import { MOON_GRID, moonCorner, moonCornerHeight } from './moon';

/** One mesh of the Moon keeping every `step`th corner. */
export function moonGeometry(step: number): THREE.BufferGeometry {
  const cols = MOON_GRID.round / step;
  const rows = MOON_GRID.rows / step;
  const position = new Float32Array((cols + 1) * (rows + 1) * 3);
  for (let row = 0, i = 0; row <= rows; row++) {
    for (let col = 0; col <= cols; col++, i += 3) {
      const n = moonCorner(col * step, row * step);
      const r = MOON_RADIUS + moonCornerHeight(col * step, row * step);
      position[i] = n[0] * r;
      position[i + 1] = n[1] * r;
      position[i + 2] = n[2] * r;
    }
  }
  const index: number[] = [];
  const at = (col: number, row: number) => row * (cols + 1) + col;
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      // The same cut as `moonGroundAt`: from the corner nearest the pole to the one opposite.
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
