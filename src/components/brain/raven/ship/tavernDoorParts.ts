/**
 * tavernDoorParts — the door between the bridge and the tavern, drawn the same
 * on both sides, and Bob's paw prints. The door's own frame: it stands on the
 * floor at the origin, against a wall behind it, facing +z into the room.
 */
import * as THREE from 'three';
import { TAVERN_DOOR } from '@/lib/raven/ship/shipLayout';
import { ball, box, place, tube, type Part, type V3 } from './bake';

const OAK = ['#7a4a26', '#6b4020', '#84522c'];
const FRAME = '#4a2f1a';
const IRON = '#2a2420';
const BRASS = '#c9983f';
const HIGH = 2.4;

export const DOOR_SIGN_AT: V3 = [0, HIGH + 0.3, 0.1];

export function tavernDoorParts(): Part[] {
  const w = TAVERN_DOOR.half * 2;
  const plank = w / 5;
  return [
    ...[0, 1, 2, 3, 4].map((i) => box([plank - 0.015, HIGH, 0.08], OAK[i % 3], [-w / 2 + plank * (i + 0.5), HIGH / 2, 0.02])),
    ...[-1, 1].map((s) => box([0.14, HIGH + 0.14, 0.18], FRAME, [s * (w / 2 + 0.07), (HIGH + 0.14) / 2, 0.03])),
    box([w + 0.28, 0.14, 0.2], FRAME, [0, HIGH + 0.07, 0.03]),
    box([w, 0.05, 0.3], FRAME, [0, 0.025, 0.1]),
    // Iron straps, a ring to pull, and firelight through the little window.
    ...[0.45, 1.35].map((y) => box([w - 0.1, 0.07, 0.02], IRON, [0, y, 0.07])),
    { shape: new THREE.TorusGeometry(0.075, 0.014, 6, 18), colour: BRASS, at: [w / 2 - 0.2, 1.05, 0.09] },
    box([0.46, 0.42, 0.03], IRON, [0, 1.8, 0.06]),
    box([0.38, 0.34, 0.03], '#ffb45a', [0, 1.8, 0.068], undefined, 'glow'),
    box([0.025, 0.34, 0.03], IRON, [0, 1.8, 0.075]),
    box([0.38, 0.025, 0.03], IRON, [0, 1.8, 0.075]),
  ];
}

/** The lamp over the door: Bob's green when her paw prints lead here, amber otherwise. */
export const doorLampParts = (green: boolean): Part[] => [
  tube(0.05, 0.08, 0.05, BRASS, [0, HIGH + 0.52, 0.1]),
  ball(0.08, green ? '#5fe08a' : '#ffb347', [0, HIGH + 0.6, 0.1], undefined, 'glow'),
];

type Point = readonly [x: number, z: number];
/** Aboard: from the bunk under the star chart, up through the galley, across the bridge to the door. */
export const SHIP_TRAIL: readonly Point[] = [[3, 2.2], [0.35, 1.9], [0.2, -9.6], [0.75, -13.2], [2.75, -14.75]];
/** In the pub, from the door (its own frame) round to the counter. */
export const PUB_TRAIL: readonly Point[] = [[0, 0.7], [0, 5], [-3.6, 8.2]];

const STRIDE = 0.42;
/** A line of green paw prints along `path`, `y` above the floor. */
export function pawParts(path: readonly Point[], y: number): Part[] {
  const parts: Part[] = [];
  let step = 0;
  let next = STRIDE / 2;
  for (let i = 0; i + 1 < path.length; i++) {
    const [ax, az] = path[i];
    const [bx, bz] = path[i + 1];
    const long = Math.hypot(bx - ax, bz - az);
    const turn = Math.atan2(bx - ax, bz - az);
    for (; next < long; next += STRIDE) {
      const side = step++ % 2 ? 0.09 : -0.09;
      const pad = (r: number, x: number, z: number): Part => ({
        shape: new THREE.CircleGeometry(r, 12), colour: '#5fe08a', at: [x, 0, z], turn: [-Math.PI / 2, 0, 0], finish: 'glow',
      });
      parts.push(...place(
        [pad(0.062, 0, 0), pad(0.023, -0.055, 0.08), pad(0.023, 0, 0.095), pad(0.023, 0.055, 0.08)],
        [ax + ((bx - ax) * next) / long + Math.cos(turn) * side, y, az + ((bz - az) * next) / long - Math.sin(turn) * side],
        turn,
      ));
    }
    next -= long;
  }
  return parts;
}
