/**
 * emberBoatParts — the shapes of Cliff's ship (*Ember's Brew*, *Embers
 * Adventures*: sails of blue and gold, a crow on the flag, cannons, gems in
 * the wheel and a king's bed in the cabin), the driftwood ferry (*Embers
 * Relics*) and the plug at the bottom of the lake. Standing on the bed of
 * their water, like every prop; measures in `emberIsle/emberBoats.ts`.
 */
import * as THREE from 'three';
import { FERRY, SHIP, shipHalfBeam } from '@/lib/brain/emberIsle/emberBoats';
import type { Part } from './emberIsleProps';

const HULL = '#6b3f22', TRIM = '#8a5a30', PLANK = '#b98a55', DARK = '#3b2616', BLUE = '#2f63c8', GOLD = '#d9ac3e', IRON = '#2c2f36', CREAM = '#efe3c4', CROW = '#12100f';
const box = (w: number, h: number, d: number, x = 0, y = 0, z = 0) => new THREE.BoxGeometry(w, h, d).translate(x, y + h / 2, z);
const rod = (r: number, h: number, x = 0, y = 0, z = 0) => new THREE.CylinderGeometry(r, r, h, 8).translate(x, y + h / 2, z);

/** The hull's skin, seen from outside and from the deck. */
function hull(): THREE.BufferGeometry {
  const LONG = 22, ROUND = 8, keel = 0.14, rail = SHIP.deck + SHIP.rail;
  const pos: number[] = [], idx: number[] = [];
  for (const outer of [true, false]) {
    const base = pos.length / 3;
    for (let i = 0; i <= LONG; i++) {
      const z = SHIP.stern + ((SHIP.bow - SHIP.stern) * i) / LONG;
      const lift = z > 3 ? ((z - 3) / (SHIP.bow - 3)) ** 2 : 0;
      for (let j = 0; j <= ROUND; j++) {
        const u = (j / ROUND) * 2 - 1, a = Math.abs(u);
        const x = Math.sign(u) * (shipHalfBeam(z) + 0.06 - (outer ? 0 : 0.05)) * a ** 0.55;
        pos.push(x, keel + lift * 1.6 + (rail + lift * 0.4 - keel - lift * 1.6) * a ** 2, z);
        if (i === LONG || j === ROUND) continue;
        const k = base + i * (ROUND + 1) + j, n = k + ROUND + 1;
        idx.push(...(outer ? [k, k + 1, n, k + 1, n + 1, n] : [k, n, k + 1, k + 1, n, n + 1]));
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

export function ship(): Part[] {
  const d = SHIP.deck, cab = SHIP.cabin;
  const parts: Part[] = [[hull(), HULL], [box(3, d + 0.35 - 0.9, 0.12, 0, 0.9, SHIP.stern + 0.02), HULL]];
  // The deck, board by board across her.
  for (let z = SHIP.stern + 0.15; z < SHIP.bow - 0.3; z += 0.3) parts.push([box(Math.max(0.1, shipHalfBeam(z + 0.15) * 2 - 0.2), 0.07, 0.29, 0, d - 0.07, z + 0.15), Math.round(z * 10) % 2 ? PLANK : '#ad7f4c']);
  // Cabin: walls, a door and two windows, and the bed below its roof.
  const mid = (cab.back + cab.front) / 2, long = cab.front - cab.back;
  for (const s of [-1, 1]) {
    parts.push([box(0.09, 0.95, long, s * cab.half, d, mid), TRIM], [box(0.09, 0.5, long, s * cab.half, d + 1.65, mid), TRIM]);
    for (const z of [cab.back + 0.1, mid, cab.front - 0.1]) parts.push([box(0.12, cab.height, 0.2, s * cab.half, d, z), DARK]);
    parts.push([box(cab.half - cab.door, cab.height, 0.09, (s * (cab.half + cab.door)) / 2, d, cab.front), TRIM], [box(0.1, cab.height, 0.14, s * cab.door, d, cab.front), DARK]);
  }
  parts.push([box(cab.half * 2, cab.height, 0.09, 0, d, cab.back), TRIM], [box(cab.half * 2 + 0.35, 0.12, long + 0.4, 0, d + cab.height, mid), DARK], [box(cab.half * 2 + 0.1, 0.08, long + 0.1, 0, d + cab.height + 0.12, mid), BLUE]);
  parts.push([box(1.9, 0.38, 2, 0, d, cab.back + 1.15), DARK], [box(1.84, 0.2, 1.94, 0, d + 0.38, cab.back + 1.15), CREAM], [box(1.9, 0.1, 1.3, 0, d + 0.54, cab.back + 1.5), BLUE], [box(1.92, 0.11, 0.2, 0, d + 0.54, cab.back + 0.85), GOLD], [box(1.95, 1, 0.1, 0, d, cab.back + 0.14), GOLD]);
  for (const s of [-1, 1]) parts.push([box(0.75, 0.16, 0.4, s * 0.45, d + 0.56, cab.back + 0.42), '#ffffff']);
  // The wheel, with gems along its rim.
  const wheel = -1.35;
  parts.push([box(0.18, 1, 0.18, 0, d, wheel), DARK], [new THREE.TorusGeometry(0.46, 0.045, 6, 22).translate(0, d + 1.15, wheel - 0.14), TRIM]);
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    parts.push([new THREE.CylinderGeometry(0.022, 0.022, 1.2, 6).rotateZ(a / 2 * 2).translate(0, d + 1.15, wheel - 0.14), TRIM]);
    parts.push([new THREE.OctahedronGeometry(0.05).translate(Math.cos(a) * 0.46, d + 1.15 + Math.sin(a) * 0.46, wheel - 0.19), ['#e0405a', '#3fc4e8', '#58d07a', '#c26cf0'][i % 4]]);
  }
  // Cannons at the rail.
  for (const [s, z] of [[-1, 0], [1, 0], [1, 2.6], [-1, 3.6], [1, 3.9]] as const) {
    const x = s * (shipHalfBeam(z) - 0.42);
    parts.push([new THREE.CylinderGeometry(0.1, 0.15, 0.95, 10).rotateZ(-s * Math.PI / 2).translate(x + s * 0.2, d + 0.46, z), IRON], [box(0.5, 0.26, 0.34, x - s * 0.05, d + 0.1, z), DARK]);
    for (const k of [-1, 1]) parts.push([new THREE.CylinderGeometry(0.12, 0.12, 0.05, 10).rotateX(Math.PI / 2).translate(x, d + 0.12, z + k * 0.2), DARK]);
  }
  // Mast, yards, and the sail in panels of blue and gold, bellied by the wind.
  const mast = 0.9, W = 4.4, PANELS = 6, ROWS = 6;
  parts.push([new THREE.CylinderGeometry(0.09, 0.16, 8.4, 10).translate(0, d + 4.2, mast), DARK]);
  for (const y of [2.6, 6.9]) parts.push([new THREE.CylinderGeometry(0.06, 0.06, W + 0.4, 8).rotateZ(Math.PI / 2).translate(0, d + y, mast + 0.16), DARK]);
  for (let i = 0; i < PANELS; i++) for (let j = 0; j < ROWS; j++) {
    const v = (j + 0.5) / ROWS, h = 4.2 / ROWS, belly = (t: number) => Math.sin(Math.PI * t) * 0.6;
    const tilt = Math.atan2(belly((j + 1) / ROWS) - belly(j / ROWS), h);
    parts.push([new THREE.BoxGeometry(W / PANELS, h * 1.06 / Math.cos(tilt), 0.03).rotateX(tilt).translate((i + 0.5) * (W / PANELS) - W / 2, d + 2.65 + v * 4.2, mast + 0.2 + belly(v)), i % 2 ? GOLD : BLUE]);
  }
  // A crow on the flag.
  const fy = d + 7.75;
  parts.push([box(0.03, 0.62, 1, 0, fy, mast - 0.6), CREAM]);
  for (const s of [-1, 1]) {
    const on = (g: THREE.BufferGeometry): Part => [g.translate(s * 0.02, fy + 0.3, mast - 0.6), CROW];
    parts.push(on(new THREE.SphereGeometry(0.13, 10, 7).scale(0.1, 0.75, 1.5)), on(new THREE.SphereGeometry(0.075, 8, 6).scale(0.15, 1, 1).translate(0, 0.1, 0.2)), on(new THREE.ConeGeometry(0.035, 0.12, 5).rotateX(Math.PI / 2).scale(0.3, 1, 1).translate(0, 0.09, 0.31)));
    parts.push(on(new THREE.ConeGeometry(0.09, 0.3, 4).scale(0.1, 1, 1).rotateX(-1.9).translate(0, -0.03, -0.27)), on(box(0.01, 0.1, 0.015, 0, -0.2, 0.03)));
  }
  // Bowsprit, an anchor over the side, and the gangplank.
  parts.push([new THREE.CylinderGeometry(0.05, 0.09, 2.6, 8).rotateX(1.25).translate(0, d + 0.75, SHIP.bow + 0.4), DARK]);
  parts.push([rod(0.035, 0.7, 1.75, d - 0.75, 4.1), IRON], [new THREE.TorusGeometry(0.24, 0.035, 6, 12, Math.PI).rotateZ(Math.PI).rotateY(Math.PI / 2).translate(1.75, d - 0.5, 4.1), IRON]);
  const p = SHIP.plank, run = p.from - p.to, drop = SHIP.deck - p.foot;
  parts.push([new THREE.BoxGeometry(Math.hypot(run, drop) + 0.3, 0.07, p.z1 - p.z0).translate(0, -0.035, 0).rotateZ(Math.atan2(drop, run)).translate((p.from + p.to) / 2, (SHIP.deck + p.foot) / 2, (p.z0 + p.z1) / 2), PLANK]);
  return parts;
}

export function ferry(): Part[] {
  const parts: Part[] = [];
  // Every piece of driftwood the soul could see: no two alike.
  const N = 9, w = (FERRY.halfX * 2) / N;
  for (let i = 0; i < N; i++) {
    const long = FERRY.halfZ * 2 + ((i * 7) % 5) * 0.12 - 0.2, r = 0.13 + ((i * 3) % 4) * 0.012;
    parts.push([new THREE.CylinderGeometry(r, r * 0.86, long, 7).rotateX(Math.PI / 2).rotateY(((i % 3) - 1) * 0.02).translate(-FERRY.halfX + (i + 0.5) * w, FERRY.deck - r, ((i % 3) - 1) * 0.09), ['#b9ab95', '#a08e75', '#cbbfa9', '#8f7f69'][(i * 5) % 4]]);
  }
  for (const z of [-1.2, 0, 1.2]) parts.push([box(FERRY.halfX * 2 + 0.1, 0.06, 0.2, 0, FERRY.deck - 0.02, z), '#8f7f69']);
  for (const z of [-1.2, 1.2]) for (let x = -1; x <= 1; x += 0.5) parts.push([new THREE.SphereGeometry(0.028, 6, 5).translate(x, FERRY.deck + 0.05, z), IRON]);
  // The ferryman's pole and lantern.
  parts.push([new THREE.CylinderGeometry(0.03, 0.035, 3.2, 7).rotateZ(-0.12).translate(1.15, FERRY.deck + 1, -0.9), TRIM]);
  parts.push([rod(0.045, 1.5, -1.05, FERRY.deck, 1.3), DARK], [box(0.2, 0.26, 0.2, -1.05, FERRY.deck + 1.5, 1.3), GOLD], [new THREE.ConeGeometry(0.17, 0.14, 4).rotateY(Math.PI / 4).translate(-1.05, FERRY.deck + 1.83, 1.3), DARK]);
  return parts;
}

export function plug(): Part[] {
  const parts: Part[] = [
    [new THREE.CylinderGeometry(1.35, 1.5, 0.16, 28).translate(0, 0.06, 0), '#6d7178'], [new THREE.CylinderGeometry(1.05, 1.2, 0.34, 28).translate(0, 0.2, 0), '#e6c25a'],
    [new THREE.TorusGeometry(0.28, 0.06, 8, 18).translate(0, 0.62, 0), '#f0d27a'],
  ];
  // Its chain, lying where it fell.
  for (let i = 0; i < 16; i++) parts.push([new THREE.TorusGeometry(0.11, 0.032, 6, 10).rotateX(i % 2 ? Math.PI / 2 : 0.35).rotateY(0.5 + i * 0.12).translate(0.35 + i * 0.17, 0.42 - Math.min(0.3, i * 0.05), Math.sin(i * 0.5) * 0.35), '#c9ced6']);
  return parts;
}
