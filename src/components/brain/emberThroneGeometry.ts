/**
 * emberThroneGeometry — Ember's Throne, on the flat summit of the dragons'
 * mountain: a small golden castle with its gate open, the throne inside, and
 * crags of rock and ice round the back. The gateway and its stone tablet are on
 * the island, out of the dragons' reach (`emberIsle/emberIslePlan.ts`).
 *
 * One vertex-coloured mesh. In its own frame the summit is y = 0, the nest is
 * at the origin and the gate looks out along +Z.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { hash01 } from '@/lib/brain/npc/npcIdentity';

const GOLD = '#e0b545', DEEP_GOLD = '#b98a2c', ROCK = '#8794a0', ICE = '#cfe0ea', BLUE = '#2f63c8';

function part(geometry: THREE.BufferGeometry, color: string): THREE.BufferGeometry {
  const g = geometry.index ? geometry.toNonIndexed() : geometry;
  g.deleteAttribute('uv');
  const c = new THREE.Color(color);
  const colors = new Float32Array(g.getAttribute('position').count * 3);
  for (let i = 0; i < colors.length; i += 3) c.toArray(colors, i);
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  g.computeVertexNormals();
  return g;
}
const box = (w: number, h: number, d: number, x: number, y: number, z: number) => new THREE.BoxGeometry(w, h, d).translate(x, y + h / 2, z);

/** A leaning five-sided spike, its foot sunk into the mountain. */
function crag(angle: number, r: number, height: number, radius: number, seed: string): THREE.BufferGeometry[] {
  const lean = (hash01(`${seed}:lean`) - 0.5) * 0.24;
  const place = (g: THREE.BufferGeometry) => g.rotateY(hash01(`${seed}:turn`) * 6).rotateZ(lean).translate(Math.sin(angle) * r, 0, Math.cos(angle) * r);
  const sunk = 14;
  const cap = height * 0.4;
  return [
    part(place(new THREE.ConeGeometry(radius, height + sunk, 6).translate(0, (height - sunk) / 2, 0)), ROCK),
    part(place(new THREE.ConeGeometry(radius * (cap / (height + sunk)) * 1.12, cap, 6).translate(0, height - cap / 2 + 0.4, 0)), ICE),
  ];
}

export function buildEmberThrone(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  // Crags round the back and sides; the front is open to the sea.
  for (let i = 0; i < 9; i++) {
    const a = Math.PI + (i - 4) * 0.5;
    const middle = 1 - Math.abs(i - 4) / 5;
    parts.push(...crag(a, 37 + 3 * hash01(`crag:${i}:r`), 22 + 42 * middle + 8 * hash01(`crag:${i}:h`), 8 + 5 * middle, `crag:${i}`));
  }
  // Castle behind the nest.
  const back = -20, front = -10, half = 11;
  parts.push(part(box(half * 2, 9, 1.4, 0, 0, back), GOLD));
  for (const s of [-1, 1]) {
    parts.push(part(box(1.4, 9, front - back, s * half, 0, (back + front) / 2), GOLD));
    parts.push(part(box(half - 3.5, 9, 1.4, (s * (half + 3.5)) / 2, 0, front), GOLD));
    for (const z of [back, front]) {
      parts.push(part(new THREE.CylinderGeometry(2.1, 2.4, 15, 10).translate(s * half, 7.5, z), GOLD));
      parts.push(part(new THREE.ConeGeometry(2.9, 5, 10).translate(s * half, 17.5, z), BLUE));
    }
  }
  parts.push(part(box(7.4, 2, 1.4, 0, 7, front), DEEP_GOLD));
  for (let x = -9; x <= 9; x += 3) parts.push(part(box(1.4, 1.3, 1.4, x, 9, back), DEEP_GOLD));
  // The throne, a dragon's size.
  parts.push(part(box(5, 1.6, 4, 0, 0, back + 3.4), DEEP_GOLD), part(box(5, 6.5, 0.9, 0, 0, back + 1.4), DEEP_GOLD), part(box(3.8, 0.3, 3, 0, 1.6, back + 3.6), BLUE));
  // The golden path, round the nest and out to the edge.
  parts.push(part(box(3, 0.12, 8, 0, 0, front + 3), GOLD), part(box(3, 0.12, 30, 0, 0, 24), GOLD));
  const merged = mergeGeometries(parts);
  parts.forEach((p) => p.dispose());
  return merged;
}
