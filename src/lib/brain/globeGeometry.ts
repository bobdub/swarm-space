import * as THREE from 'three';
import { FINE, fineAt, type Globe } from './globe';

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
  // Where the natural ground is: here the same place, but not where land was reshaped (`fineCellGeometry`).
  g.setAttribute('natural', g.getAttribute('position'));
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

/** Draw the whole-cut mesh (`step` 1) without these cells: something else is drawn there. */
export function leaveOutCells(g: THREE.BufferGeometry, globe: Globe, cells: Iterable<number>): void {
  const index = g.getIndex()!;
  const whole: Uint32Array | Uint16Array = g.userData.whole ??= index.array.slice();
  index.array.set(whole);
  const { round, rows } = globe;
  for (const cell of cells) {
    const col = cell % round;
    const row = Math.floor(cell / round);
    // The rows at the poles have one triangle a cell, the others two.
    const from = row === 0 ? col * 3 : round * 3 + (row - 1) * round * 6 + col * (row === rows - 1 ? 3 : 6);
    index.array.fill(0, from, from + (row === 0 || row === rows - 1 ? 3 : 6));
  }
  index.needsUpdate = true;
}

/** How far apart (m) the slope of reshaped ground is measured. */
const SLOPE_M = 0.3;

/** One reshaped cell, in the fine triangles `groundAt` stands on, lit like the plain mesh `ground` round it. */
export function fineCellGeometry(globe: Globe, cell: number, ground: THREE.BufferGeometry): THREE.BufferGeometry {
  const col = cell % globe.round;
  const row = Math.floor(cell / globe.round);
  const plain = ground.getAttribute('normal') as THREE.BufferAttribute;
  const normalAt = (c: number, r: number) => new THREE.Vector3().fromBufferAttribute(plain, r * (globe.round + 1) + c);
  const [position, natural, normal, index]: [number[], number[], number[], number[]] = [[], [], [], []];
  const [n, east, north, at, light] = Array.from({ length: 5 }, () => new THREE.Vector3());
  /** How much higher (m) than the natural ground it is, `e` and `f` m to the side of `n`. */
  const raisedAt = (e: number, f: number) => {
    const v = at.copy(n).addScaledVector(east, e / globe.radius).addScaledVector(north, f / globe.radius).normalize().toArray();
    return globe.groundAt(v) - globe.naturalAt(v);
  };
  for (const half of [0, 1] as const) {
    if (half === 0 ? row === globe.rows - 1 : row === 0) continue;
    const { natural: from, drawn } = globe.fineHalf(cell, half);
    const [a, b, d] = [normalAt(col, row), half === 0 ? normalAt(col, row + 1) : normalAt(col + 1, row), normalAt(col + 1, row + 1)];
    const first = position.length / 3;
    for (let i = 0; i <= FINE; i++) {
      for (let j = 0; j <= i; j++) {
        const k = fineAt(i, j);
        position.push(...drawn[k]);
        natural.push(...from[k]);
        n.fromArray(from[k]).normalize();
        east.set(-n.z, 0, n.x).normalize();
        north.crossVectors(east, n);
        light.set(0, 0, 0).addScaledVector(a, 1 - i / FINE).addScaledVector(b, (i - j) / FINE).addScaledVector(d, j / FINE).normalize()
          .addScaledVector(east, (raisedAt(-SLOPE_M, 0) - raisedAt(SLOPE_M, 0)) / (2 * SLOPE_M))
          .addScaledVector(north, (raisedAt(0, -SLOPE_M) - raisedAt(0, SLOPE_M)) / (2 * SLOPE_M))
          .normalize();
        normal.push(light.x, light.y, light.z);
        if (i === FINE) continue;
        const [here, below, across] = [first + k, first + fineAt(i + 1, j), first + fineAt(i + 1, j + 1)];
        // The plain mesh turns its two halves the two ways round, to face outward.
        const face = (p: number, q: number, r: number) => (half === 0 ? index.push(p, r, q) : index.push(p, q, r));
        face(here, below, across);
        if (j < i) face(here, across, first + fineAt(i, j + 1));
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute('natural', new THREE.Float32BufferAttribute(natural, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  g.setIndex(index);
  g.computeBoundingSphere();
  return g;
}
