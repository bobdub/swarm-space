/** sharkShape — a shark's body, fins and tail, for the ones at sea and the one landed on the beach. */
import * as THREE from 'three';

export const SHARK_COLOR = '#6b7783';
export const SHARK_BELLY = '#c9cfd4';

function triangleFins(tris: number[][]): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(tris.flat()), 3));
  g.computeVertexNormals();
  return g;
}

export function sharkGeometries(): { body: THREE.BufferGeometry; fins: THREE.BufferGeometry; tail: THREE.BufferGeometry } {
  // About 2.8 m nose to tail, body centre at the origin.
  const body = new THREE.SphereGeometry(1, 16, 10);
  body.scale(0.32, 0.36, 1.35);
  const fins = triangleFins([
    // dorsal fin: swept back, tall enough to break the surface
    [0, 0.3, -0.35], [0, 0.3, 0.25], [0, 0.98, 0.32],
    // pectoral fins
    [-0.25, -0.12, -0.35], [-0.25, -0.12, 0.05], [-0.85, -0.3, 0.2],
    [0.25, -0.12, -0.35], [0.85, -0.3, 0.2], [0.25, -0.12, 0.05],
  ]);
  const tail = triangleFins([
    // tall upper lobe, short lower lobe; pivots at the tail root (z = 0)
    [0, 0.05, 0], [0, 0.7, 0.55], [0, 0.15, 0.25],
    [0, -0.05, 0], [0, 0.05, 0.2], [0, -0.42, 0.42],
  ]);
  return { body, fins, tail };
}
