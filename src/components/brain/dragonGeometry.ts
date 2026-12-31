/** Anatomical procedural fallback: elongated body, tapered tail, horns and ribbed wing membranes. */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const normalized = parts.map(g => {
    const n = g.index ? g.toNonIndexed() : g;
    n.deleteAttribute('uv');
    return n;
  });
  const out = mergeGeometries(normalized)!;
  for (const g of new Set([...parts, ...normalized])) g.dispose();
  out.computeBoundingSphere();
  return out;
}
function tint(g: THREE.BufferGeometry, color: string): THREE.BufferGeometry {
  const p = g.getAttribute('position');
  const c = new THREE.Color(color);
  const colors = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    const variation = 0.91 + 0.09 * Math.sin(p.getX(i) * 7 + p.getY(i) * 13 + p.getZ(i) * 9);
    colors.set([c.r * variation, c.g * variation, c.b * variation], i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return g;
}
function ellipsoid(x: number, y: number, z: number, sx: number, sy: number, sz: number, color: string) {
  return tint(new THREE.SphereGeometry(1, 16, 10).scale(sx, sy, sz).translate(x, y, z), color);
}
function bone(a: number[], b: number[], ra: number, rb: number, color: string) {
  const start = new THREE.Vector3(...a as [number, number, number]);
  const end = new THREE.Vector3(...b as [number, number, number]);
  const direction = end.clone().sub(start);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.clone().normalize());
  return tint(new THREE.CylinderGeometry(rb, ra, direction.length(), 8).applyQuaternion(q).translate(...start.add(end).multiplyScalar(0.5).toArray()), color);
}
/** Where the legs join the body (m from its middle), and how far a sleeper draws them up. */
export const DRAGON_HIP_Y = -0.4;
export const DRAGON_LEG_TUCK = 0.45;

export function buildDragonGeometry() {
  const skin = '#738c9c', belly = '#b2c0c4', horn = '#d5d0bc';
  const parts = [ellipsoid(0, 0, 0, 2.5, 2.1, 5.2, skin), ellipsoid(0, -1.1, -0.8, 2.1, 1.1, 4.1, belly)];
  const legs: THREE.BufferGeometry[] = [];
  // Neck arches into a long muzzle, rather than a human/avatar silhouette.
  parts.push(bone([0, 0.8, -3], [0, 2.2, -7], 1.65, 1.0, skin));
  parts.push(ellipsoid(0, 2.4, -7.8, 1.35, 1.2, 2.2, skin), ellipsoid(0, 2, -9.7, 1.05, 0.6, 1.9, skin));
  parts.push(ellipsoid(-1.04, 2.8, -8.8, 0.2, 0.15, 0.35, '#d8ad58'), ellipsoid(1.04, 2.8, -8.8, 0.2, 0.15, 0.35, '#d8ad58'));
  for (const side of [-1, 1]) {
    parts.push(bone([side * 0.9, 3, -7], [side * 1.7, 4.7, -5.5], 0.48, 0.025, horn));
    for (const z of [-2.6, 2.8]) {
      legs.push(bone([side * 1.8, DRAGON_HIP_Y, z], [side * 2.2, -2.7, z + 1], 0.8, 0.4, skin));
      legs.push(bone([side * 2.2, -2.7, z + 1], [side * 1.9, -3.6, z], 0.4, 0.2, skin));
      for (let toe = -1; toe <= 1; toe++) legs.push(bone([side * 1.9 + toe * 0.22, -3.6, z], [side * 1.9 + toe * 0.28, -3.8, z - 0.9], 0.15, 0.015, horn));
    }
  }
  let last = [0, 0, 3.5];
  for (let i = 0; i < 12; i++) {
    const next = [Math.sin(i * 0.24) * 1.5, -i * 0.15, 4.5 + i * 0.9];
    parts.push(bone(last, next, Math.max(0.08, 1.3 - i * 0.11), Math.max(0.02, 1.19 - i * 0.11), skin));
    last = next;
  }
  for (let i = 0; i < 14; i++) {
    const z = -5 + i * 1.05;
    const y = z < 4 ? 2 : 1.5 - (z - 4) * 0.28;
    parts.push(bone([0, y, z], [0, y + (i < 9 ? 1 : 0.5), z + 0.45], 0.45, 0.01, horn));
  }
  const wingParts: THREE.BufferGeometry[] = [];
  const root = [0, 0, 0];
  const elbow = [6.5, 1.5, -1.5];
  const wrist = [12, 2, -4];
  wingParts.push(bone(root, elbow, 0.65, 0.35, skin), bone(elbow, wrist, 0.35, 0.22, skin));
  const fingers = [[16, 1, -6], [16, 0.3, 0], [13.5, -0.3, 5], [8, -0.8, 7], [1, -0.7, 5]];
  for (const tip of fingers) wingParts.push(bone(wrist, tip, 0.2, 0.025, skin));
  const vertices: number[] = [];
  for (let f = 0; f < fingers.length - 1; f++) {
    // Curved/scalloped trailing edges; ribs and membrane share endpoints.
    const a = new THREE.Vector3(...fingers[f] as [number, number, number]);
    const b = new THREE.Vector3(...fingers[f + 1] as [number, number, number]);
    const w = new THREE.Vector3(...wrist as [number, number, number]);
    for (let j = 0; j < 8; j++) {
      const edge = (u: number) => a.clone().lerp(b, u).lerp(w, Math.sin(u * Math.PI) * 0.12);
      vertices.push(...w.toArray(), ...edge(j / 8).toArray(), ...edge((j + 1) / 8).toArray());
    }
  }
  const membrane = new THREE.BufferGeometry();
  membrane.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  membrane.computeVertexNormals();
  wingParts.push(tint(membrane, '#506a7b'));
  return { body: merge(parts), legs: merge(legs).translate(0, -DRAGON_HIP_Y, 0), wing: merge(wingParts) };
}