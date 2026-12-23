/**
 * shipParts — what The Raven is built of, in the ship frame of
 * `shipLayout.ts`: the hull with real openings for windows, the beak, wings,
 * engines and legs outside, and the four rooms inside. Drawing only; every
 * wall and fitting that stops you is placed from the same layout constants
 * the physics reads.
 */
import * as THREE from 'three';
import {
  BOW_Z, BULKHEADS, BULKHEAD_T, BUNK, BUNKS_Z, BUNK_DOOR, CEILING, CHEST, CONSOLE, CORRIDOR_T, CORRIDOR_X,
  COUNTER, DESK, DOOR_H, DOOR_HALF, HULL_STATIONS, LOG_SCREEN, PILOT_SEAT, RAMP_HALF, RAMP_RAIL_ABOVE, RAMP_SLOPE,
  REACTORS, REACTOR_R, SIDE_CONSOLE, STERN_Z, TABLE, WALL_T, hullHalfWidthAt,
} from '@/lib/raven/ship/shipLayout';
import { BELLY_T } from '@/lib/raven/ship/berth';
import { ball, box, loft, place, tube, type Part, type V3 } from './bake';

const HULL = '#3b332e';
const PLATE = '#50453d';
const PLATE_2 = '#443a34';
const PANEL = '#5a4737';
const PANEL_2 = '#4c3c2f';
const RIB = '#7a5f43';
const FLOOR = '#40342a';
const TREAD = '#564638';
const STEEL = '#8d8a84';
const BRASS = '#c9983f';
const LEATHER = '#4a3022';
const AMBER = '#ffb347';
const AMBER_DIM = '#c87f2c';

interface Opening { from: number; to: number; low: number; high: number }
type Glass = { at: V3; turnY: number; width: number; height: number };

/** One straight run of hull wall between two stations on one side, with its windows. */
function wallRun(a: { x: number; z: number }, b: { x: number; z: number }, windows: Opening[], outward: 1 | -1, glass: Glass[]): Part[] {
  const len = Math.hypot(b.x - a.x, b.z - a.z);
  const turnY = Math.atan2(-(b.z - a.z), b.x - a.x);
  const c = Math.cos(turnY);
  const s = Math.sin(turnY);
  /** Along the run, up, and out through the wall. */
  const at = (u: number, y: number, out: number): V3 => {
    const v = out * outward;
    return [a.x + u * c + v * s, y, a.z - u * s + v * c];
  };
  const parts: Part[] = [];
  const slab = (u0: number, u1: number, y0: number, y1: number) => {
    if (u1 - u0 < 0.01 || y1 - y0 < 0.01) return;
    const mid = (u0 + u1) / 2;
    parts.push(
      box([u1 - u0, y1 - y0, WALL_T / 2], PANEL_2, at(mid, (y0 + y1) / 2, WALL_T / 4), [0, turnY, 0]),
      box([u1 - u0 + 0.02, y1 - y0, WALL_T / 2], HULL, at(mid, (y0 + y1) / 2, (WALL_T * 3) / 4), [0, turnY, 0], 'hull'),
    );
  };
  let u = 0;
  for (const w of windows) {
    slab(u, w.from, 0, CEILING);
    slab(w.from, w.to, 0, w.low);
    slab(w.from, w.to, w.high, CEILING);
    const mid = (w.from + w.to) / 2;
    const width = w.to - w.from;
    const height = w.high - w.low;
    // The frame, with a lit sill.
    for (const y of [w.low, w.high]) parts.push(box([width + 0.12, 0.09, WALL_T + 0.1], RIB, at(mid, y, WALL_T / 2), [0, turnY, 0]));
    for (const e of [w.from, w.to]) parts.push(box([0.09, height, WALL_T + 0.1], RIB, at(e, w.low + height / 2, WALL_T / 2), [0, turnY, 0]));
    parts.push(box([width * 0.9, 0.025, 0.03], AMBER_DIM, at(mid, w.low - 0.1, -0.02), [0, turnY, 0], 'glow'));
    glass.push({ at: at(mid, w.low + height / 2, WALL_T / 2), turnY, width, height });
    u = w.to;
  }
  slab(u, len, 0, CEILING);
  return parts;
}

/** Windows of each wall run, stern to bow, as distances along the run. */
const RUN_WINDOWS: Opening[][] = [
  [],
  [-0.65, 2, 4.65].map((z) => 6 - z).sort((p, q) => p - q).map((u) => ({ from: u - 0.85, to: u + 0.85, low: 1.05, high: 2.35 })),
  [{ from: 0.6, to: 3.7, low: 1.1, high: 2.6 }, { from: 4.3, to: 7.4, low: 1.1, high: 2.6 }],
  [{ from: 0.4, to: 2.75, low: 1.1, high: 2.7 }],
  [{ from: 0.35, to: 4.85, low: 1.1, high: 2.85 }],
];

/** A flat plate the shape of the deck, `grow` wider all round. */
function deckPlate(top: number, thick: number, colour: string, grow: number): Part {
  const s = new THREE.Shape();
  const right = HULL_STATIONS.map((p) => [p.half + grow, p.z + (p.z === BOW_Z ? -grow : p.z === STERN_Z ? grow : 0)]);
  // Shape y is ship −z, so the extrusion comes out along up once laid flat.
  right.forEach(([x, z], i) => (i ? s.lineTo(x, -z) : s.moveTo(x, -z)));
  [...right].reverse().forEach(([x, z]) => s.lineTo(-x, -z));
  s.closePath();
  const shape = new THREE.ExtrudeGeometry(s, { depth: thick, bevelEnabled: false });
  return { shape, colour, at: [0, top - thick, 0], turn: [-Math.PI / 2, 0, 0] };
}

const RING = 20;
/** An oval ring across the ship at `z`. */
const oval = (z: number, half: number, top: number, bottom: number): V3[] =>
  Array.from({ length: RING }, (_, i) => {
    const a = (i / RING) * Math.PI * 2;
    return [Math.cos(a) * half, (top + bottom) / 2 + (Math.sin(a) * (top - bottom)) / 2, z];
  });
/** A dome ring: flat along the bottom, arched on top. */
const arch = (z: number, half: number, base: number, rise: number): V3[] =>
  Array.from({ length: RING }, (_, i) => {
    const a = (i / (RING - 1)) * Math.PI;
    return [Math.cos(a) * half, base + Math.sin(a) * rise, z];
  });

const BACK_RISE: ReadonlyArray<[z: number, rise: number]> = [[-19.2, 0.35], [-17, 1], [-13, 1.6], [-6, 2], [4, 1.8], [11, 1.2], [15, 0.6]];
function backRise(z: number): number {
  const r = BACK_RISE;
  for (let i = 1; i < r.length; i++) {
    if (z <= r[i][0]) return r[i - 1][1] + ((z - r[i - 1][0]) / (r[i][0] - r[i - 1][0])) * (r[i][1] - r[i - 1][1]);
  }
  return r[r.length - 1][1];
}

/** Everything seen from outside: back, belly, beak, wings, tail and engines. */
function exterior(): Part[] {
  const parts: Part[] = [
    deckPlate(-0.06, BELLY_T - 0.06, HULL, WALL_T),
    { shape: loft(BACK_RISE.map(([z, rise]) => arch(z, hullHalfWidthAt(z) + WALL_T + 0.05, CEILING + 0.08, rise))), colour: HULL },
  ];
  // Feather plates, overlapping from the beak back.
  for (let row = 0; row < 18; row++) {
    const z = 13.6 - row * 1.75;
    // The wide end of the plate, so none cuts in through the ceiling where the hull narrows.
    const half = hullHalfWidthAt(z + 1.2) + WALL_T + 0.1;
    const rise = backRise(z);
    for (let k = 0; k < 7; k++) {
      const a = ((k + (row % 2 ? 0.5 : 0) + 0.25) / 7.5) * Math.PI;
      const nx = Math.cos(a) / half;
      const ny = Math.sin(a) / rise;
      parts.push(box([1.75, 0.07, 2.3], (row + k) % 3 ? PLATE : PLATE_2,
        [Math.cos(a) * half, CEILING + Math.sin(a) * rise + 0.03, z], [0.075, 0, Math.atan2(-nx, ny)]));
    }
    // Breast plates along each flank, below the windows.
    for (const side of [-1, 1]) {
      const edge = hullHalfWidthAt(z) + WALL_T;
      const lean = z < -13 ? 0.31 : z < -10 ? 0.1 : 0;
      parts.push(box([0.08, 0.95, 2.1], row % 2 ? PLATE : PLATE_2, [side * (edge + 0.1), 0.28, z], [0.09, side * lean, side * -0.12]));
    }
  }
  // Head and hooked beak, low enough to see over from the bridge.
  parts.push(
    { shape: loft([
      oval(-17.6, 2.95, 0.85, -0.75), oval(-19.3, 2.5, 0.8, -0.9), oval(-20.8, 1.75, 0.5, -0.95),
      oval(-22.2, 1.05, 0.02, -1.1), oval(-23.4, 0.55, -0.55, -1.35), oval(-24.2, 0.2, -1.15, -1.75), oval(-24.5, 0.03, -1.8, -1.95),
    ]), colour: PLATE_2 },
    // The brow over the bridge window.
    box([5.4, 0.3, 1.5], PLATE, [0, CEILING + 0.12, -19.05], [0.16, 0, 0]),
  );
  for (const side of [-1, 1]) {
    parts.push(
      ball(0.42, AMBER, [side * 2.22, 0.22, -19.7], [0.5, 0.72, 1.15], 'glow'),
      ball(0.17, '#1a0d02', [side * 2.42, 0.22, -19.8], [0.35, 1.6, 0.7]),
      box([0.3, 0.12, 1.5], PLATE, [side * 2.25, 0.62, -19.6], [0.12, side * 0.28, side * 0.35]),
    );
    // Half-folded wings, long feathers fanned back from the shoulder.
    for (let i = 0; i < 9; i++) {
      const sweep = 1.02 - i * 0.1;
      const long = 9.6 - Math.abs(i - 3) * 0.55;
      const root: V3 = [side * (5 + i * 0.09), CEILING + 0.6 - i * 0.03, -6.5 + i * 1.35];
      const dx = side * Math.sin(sweep);
      const dz = Math.cos(sweep);
      parts.push(box([1.75, 0.1, long], i % 2 ? PLATE : PLATE_2,
        [root[0] + (dx * long) / 2, root[1] - long * 0.05, root[2] + (dz * long) / 2], [0.1, side * sweep, 0]));
    }
    parts.push(box([0.9, 0.5, 11.5], HULL, [side * 4.7, CEILING + 0.3, -1.2], [0, 0, 0]));
    // Engines on short pylons.
    parts.push(
      box([1.3, 0.4, 3.4], HULL, [side * 5.4, 1.2, 10.6]),
      { shape: loft([oval(6.4, 0.5, 1.55, 0.85), oval(7.2, 1.05, 2.25, 0.15), oval(11.6, 1.15, 2.35, 0.05), oval(14, 0.85, 2.05, 0.35)]
        .map((ring) => ring.map(([x, y, z]) => [x + side * 6.5, y, z] as V3))), colour: PLATE },
      tube(0.8, 0.8, 0.1, AMBER, [side * 6.5, 1.2, 13.9], [Math.PI / 2, 0, 0], 'glow'),
      tube(0.46, 0.46, 0.1, '#ffe3ad', [side * 6.5, 1.2, 13.98], [Math.PI / 2, 0, 0], 'glow'),
    );
    for (const z of [8, 9.4, 10.8]) parts.push(box([2.36, 0.07, 0.12], AMBER_DIM, [side * 6.5, 1.2, z], undefined, 'glow'));
  }
  for (let i = -2; i <= 2; i++) {
    parts.push(box([1.5, 0.1, 6], i % 2 ? PLATE : PLATE_2, [i * 0.95, CEILING + 0.75 - Math.abs(i) * 0.1, 17], [-0.05, i * 0.17, 0]));
  }
  return parts.map((p) => ({ ...p, finish: p.finish ?? 'hull' }));
}

/** Hull walls, deck, ceiling, bulkheads and the lights along them. */
function shell(glass: Glass[]): Part[] {
  const parts: Part[] = [
    deckPlate(0, 0.06, FLOOR, 0),
    deckPlate(CEILING + 0.06, 0.06, PANEL_2, 0),
  ];
  for (const side of [1, -1] as const) {
    for (let i = 0; i + 1 < HULL_STATIONS.length; i++) {
      const p = HULL_STATIONS[i];
      const q = HULL_STATIONS[i + 1];
      parts.push(...wallRun({ x: side * p.half, z: p.z }, { x: side * q.half, z: q.z }, RUN_WINDOWS[i], side, glass));
    }
    // Stern wall, either side of the ramp.
    const w = HULL_STATIONS[0].half + WALL_T - RAMP_HALF;
    parts.push(
      box([w, CEILING, WALL_T], PANEL_2, [side * (RAMP_HALF + w / 2), CEILING / 2, STERN_Z + WALL_T / 2]),
      box([w, CEILING, 0.08], HULL, [side * (RAMP_HALF + w / 2), CEILING / 2, STERN_Z + WALL_T + 0.03], undefined, 'hull'),
      box([0.1, DOOR_H, 0.06], AMBER, [side * (RAMP_HALF + 0.12), DOOR_H / 2, STERN_Z + WALL_T + 0.1], undefined, 'glow'),
    );
    // Strip lights and pipes the length of the ship.
    parts.push(
      box([0.12, 0.05, 23.6], AMBER, [side * 2.6, CEILING - 0.03, 1.9], undefined, 'glow'),
      tube(0.09, 0.09, 23.6, RIB, [side * 4.3, CEILING - 0.14, 1.9], [Math.PI / 2, 0, 0]),
      tube(0.05, 0.05, 23.6, BRASS, [side * 4.12, CEILING - 0.08, 1.9], [Math.PI / 2, 0, 0]),
      // Runner lights on the deck, so the way forward reads at night.
      box([0.05, 0.012, 30], AMBER_DIM, [side * 0.78, 0.008, -1.4], undefined, 'glow'),
    );
  }
  const front = hullHalfWidthAt(BOW_Z) * 2;
  parts.push(...wallRun({ x: -front / 2, z: BOW_Z }, { x: front / 2, z: BOW_Z },
    [0, 1, 2].map((i) => ({ from: 0.15 + i * 1.67, to: 0.15 + i * 1.67 + 1.56, low: 1.05, high: 3 })), -1, glass));
  for (let z = -16; z <= 12; z += 2) {
    const half = hullHalfWidthAt(z);
    parts.push(box([half * 2, 0.12, 0.14], RIB, [0, CEILING - 0.06, z]), box([half * 2, 0.008, 0.03], TREAD, [0, 0.006, z]));
  }
  for (const z of BULKHEADS) {
    const w = HULL_STATIONS[0].half - DOOR_HALF;
    for (const side of [1, -1]) {
      parts.push(
        box([w, CEILING, BULKHEAD_T], PANEL, [side * (DOOR_HALF + w / 2), CEILING / 2, z]),
        box([0.12, DOOR_H, BULKHEAD_T + 0.12], RIB, [side * (DOOR_HALF + 0.06), DOOR_H / 2, z]),
        box([0.03, DOOR_H - 0.4, BULKHEAD_T + 0.14], AMBER_DIM, [side * (DOOR_HALF + 0.17), DOOR_H / 2, z], undefined, 'glow'),
      );
    }
    parts.push(box([DOOR_HALF * 2 + 0.24, CEILING - DOOR_H, BULKHEAD_T + 0.12], RIB, [0, (CEILING + DOOR_H) / 2, z]));
  }
  return parts;
}

const SCREENS = ['#ffb347', '#ff9130', '#ffd27a'];
/** A bank of lit instruments on a sloping desk, `width` wide, facing +z. */
function instruments(width: number, seed: number): Part[] {
  const parts: Part[] = [];
  const n = Math.floor(width / 0.62);
  for (let i = 0; i < n; i++) {
    const x = (i - (n - 1) / 2) * 0.62;
    parts.push(box([0.54, 0.02, 0.36], '#1b0f05', [x, 0.03, 0]));
    const kind = (i * 7 + seed) % 3;
    if (kind === 0) for (let b = 0; b < 5; b++) parts.push(box([0.06, 0.012, 0.06 + ((b * 5 + i + seed) % 5) * 0.045], SCREENS[b % 3], [x - 0.18 + b * 0.09, 0.045, 0], undefined, 'glow'));
    else if (kind === 1) {
      for (const r of [0.06, 0.13]) parts.push({ shape: new THREE.TorusGeometry(r, 0.007, 4, 20), colour: AMBER, at: [x, 0.045, 0], turn: [Math.PI / 2, 0, 0], finish: 'glow' });
      parts.push(box([0.012, 0.012, 0.13], AMBER, [x + 0.03, 0.045, -0.04], [0, -0.7, 0], 'glow'));
    } else for (let b = 0; b < 4; b++) parts.push(box([0.2 + ((b * 3 + seed) % 4) * 0.06, 0.012, 0.03], SCREENS[(b + 1) % 3], [x - 0.04, 0.045, -0.12 + b * 0.08], undefined, 'glow'));
  }
  return parts;
}

const tilt = (parts: Part[], angle: number, at: V3, turnY = 0): Part[] => {
  const m = new THREE.Matrix4().makeRotationX(angle);
  return place(place(parts, [0, 0, 0]).map((p) => ({ ...p, shape: p.shape.applyMatrix4(m) })), at, turnY);
};

function chair(): Part[] {
  return [
    tube(0.09, 0.2, 0.42, '#1b1612', [0, 0.21, 0]),
    box([0.66, 0.14, 0.62], LEATHER, [0, 0.48, 0]),
    box([0.66, 0.85, 0.14], LEATHER, [0, 0.95, 0.3], [0.12, 0, 0]),
    box([0.4, 0.2, 0.13], LEATHER, [0, 1.42, 0.36], [0.12, 0, 0]),
    ...[-1, 1].flatMap((s) => [
      box([0.1, 0.08, 0.5], '#2a221c', [s * 0.38, 0.72, 0]),
      ball(0.045, AMBER, [s * 0.38, 0.82, -0.2], undefined, 'glow'),
    ]),
  ];
}

function bridge(): Part[] {
  const { half, z0, z1, top } = CONSOLE;
  const depth = z1 - z0;
  const mid = (z0 + z1) / 2;
  const parts: Part[] = [
    box([half * 2, top - 0.1, depth], PANEL_2, [0, (top - 0.1) / 2, mid]),
    ...tilt([box([half * 2, 0.05, depth], RIB), ...instruments(half * 2, 1)], 0.22, [0, top - 0.03, mid]),
    box([half * 2, 0.03, 0.02], AMBER, [0, 0.75, z1 + 0.012], undefined, 'glow'),
    ...place(chair(), [PILOT_SEAT.x, 0, PILOT_SEAT.z]),
    // The two control sticks, waiting for a pilot.
    ...[-0.2, 0.2].flatMap((x) => [
      tube(0.025, 0.04, 0.3, '#15110e', [x, top + 0.13, z1 - 0.2], [0.25, 0, 0]),
      ball(0.05, BRASS, [x, top + 0.29, z1 - 0.16]),
    ]),
  ];
  for (const side of [1, -1]) {
    const s = SIDE_CONSOLE;
    const outer = hullHalfWidthAt(s.z0);
    parts.push(
      box([outer - s.inner, s.top - 0.08, s.z1 - s.z0], PANEL_2, [side * (s.inner + outer) / 2, (s.top - 0.08) / 2, (s.z0 + s.z1) / 2]),
      ...tilt([box([s.z1 - s.z0, 0.05, 0.75], RIB), ...instruments(s.z1 - s.z0, side + 3)], 0.2, [side * (s.inner + 0.33), s.top - 0.03, (s.z0 + s.z1) / 2], -side * Math.PI / 2),
    );
    for (const z of [-13.4, -11.8]) {
      if (side > 0) continue; // the ship log stands on that side
      parts.push(tube(0.24, 0.24, 0.1, LEATHER, [side * 2.75, 0.52, z]), tube(0.05, 0.14, 0.48, '#1b1612', [side * 2.75, 0.24, z]));
    }
  }
  // The ship log's stand. Its lit page is drawn separately.
  parts.push(...place([
    box([0.16, 1.2, 0.12], RIB, [0, 0.6, -0.08]),
    box([0.5, 0.06, 0.42], '#1b1612', [0, 0.03, -0.05]),
    box([1, 0.7, 0.06], BRASS, [0, 1.45, -0.03]),
  ], [LOG_SCREEN.x, 0, LOG_SCREEN.z], LOG_TURN));
  return parts;
}
/** The log faces the doorway, a little towards the middle of the bridge. */
export const LOG_TURN = -0.45;

function galley(): Part[] {
  const wall = hullHalfWidthAt(-6);
  const len = COUNTER.z1 - COUNTER.z0;
  const mid = (COUNTER.z0 + COUNTER.z1) / 2;
  const w = wall - COUNTER.x0;
  const x = COUNTER.x0 + w / 2;
  const t = COUNTER.top;
  const parts: Part[] = [
    box([w, t - 0.06, len], '#5b4431', [x, (t - 0.06) / 2, mid]),
    box([w + 0.08, 0.06, len + 0.06], '#b58a5a', [x - 0.03, t - 0.03, mid]),
    // Sink and tap
    box([0.5, 0.02, 0.75], STEEL, [x, t + 0.005, -8.2]),
    tube(0.02, 0.02, 0.32, STEEL, [x + 0.28, t + 0.16, -8.2]),
    box([0.24, 0.03, 0.03], STEEL, [x + 0.17, t + 0.31, -8.2]),
    // Stove, a ring alight and a kettle
    box([0.62, 0.04, 1.05], '#171310', [x, t + 0.02, -6.2]),
    { shape: new THREE.TorusGeometry(0.12, 0.022, 6, 20), colour: '#59b4ff', at: [x, t + 0.05, -5.95], turn: [Math.PI / 2, 0, 0], finish: 'glow' },
    ball(0.17, '#b0562c', [x, t + 0.2, -5.95], [1, 0.85, 1]),
    tube(0.03, 0.05, 0.2, '#b0562c', [x - 0.2, t + 0.24, -5.95], [0, 0, 0.9]),
    tube(0.18, 0.14, 0.22, STEEL, [x, t + 0.15, -6.5]),
    // Bread bin, jars and mugs
    box([0.4, 0.26, 0.5], '#8a6238', [x + 0.05, t + 0.13, -4.6]),
  ];
  ['#7fae5a', '#c96a3a', '#d9b45a'].forEach((c, i) => parts.push(tube(0.07, 0.07, 0.2, c, [x + 0.15, t + 0.1, -7.5 + i * 0.22])));
  for (let i = 0; i < 6; i++) parts.push(box([0.02, 0.6, 0.78], i % 2 ? '#6a5039' : '#614832', [COUNTER.x0 - 0.01, 0.45, COUNTER.z0 + 0.47 + i * 0.93]));
  // The crew's table
  const tx = (TABLE.x0 + TABLE.x1) / 2;
  const tz = (TABLE.z0 + TABLE.z1) / 2;
  parts.push(
    box([TABLE.x1 - TABLE.x0, 0.07, TABLE.z1 - TABLE.z0], '#94693f', [tx, TABLE.top - 0.035, tz]),
    ...[TABLE.z0 + 0.3, TABLE.z1 - 0.3].map((z) => box([0.9, TABLE.top - 0.07, 0.1], '#5b4431', [tx, (TABLE.top - 0.07) / 2, z])),
    box([0.34, 0.06, 2.4], '#7a5634', [TABLE.x0 - 0.35, 0.45, tz]),
    box([0.26, 0.42, 2.1], '#4a3626', [TABLE.x0 - 0.35, 0.21, tz]),
  );
  // Six mugs, one for each berth
  for (let i = 0; i < 6; i++) parts.push(tube(0.045, 0.04, 0.1, ['#c9543a', '#d9b45a', '#5fae7a', '#5a8fc9', '#a06ac0', '#e0d6c4'][i], [tx + (i % 2 ? 0.42 : -0.42), TABLE.top + 0.05, tz - 0.9 + Math.floor(i / 2) * 0.9]));
  // Dan's flower, in a slipper
  parts.push(
    box([0.13, 0.07, 0.28], '#8a4a6a', [tx, TABLE.top + 0.035, tz]),
    tube(0.008, 0.008, 0.26, '#4f9a4a', [tx, TABLE.top + 0.18, tz - 0.05]),
    ball(0.045, '#ffd45a', [tx, TABLE.top + 0.33, tz - 0.05], undefined, 'glow'),
    ...Array.from({ length: 6 }, (_, i) => ball(0.045, '#e07ac8', [tx + Math.cos(i * 1.047) * 0.07, TABLE.top + 0.33, tz - 0.05 + Math.sin(i * 1.047) * 0.07], [1, 0.45, 1])),
  );
  return parts;
}

const BLANKETS = ['#8a3a34', '#3f6a8a', '#5a7a3a', '#8a6a2c', '#6a4a8a', '#3a7a72'];
function bunks(): Part[] {
  const parts: Part[] = [];
  const wall = hullHalfWidthAt(2);
  const w = wall - BUNK.inner;
  for (const side of [1, -1]) {
    for (const [a, b] of [[-2, BUNK_DOOR.from], [BUNK_DOOR.to, 6]]) {
      parts.push(
        box([CORRIDOR_T, CEILING, b - a], PANEL, [side * CORRIDOR_X, CEILING / 2, (a + b) / 2]),
        box([CORRIDOR_T + 0.04, 0.05, b - a - 0.3], AMBER_DIM, [side * CORRIDOR_X, 1.2, (a + b) / 2], undefined, 'glow'),
      );
    }
    for (const z of [BUNK_DOOR.from, BUNK_DOOR.to]) parts.push(box([CORRIDOR_T + 0.1, CEILING, 0.1], RIB, [side * CORRIDOR_X, CEILING / 2, z]));
    BUNKS_Z.forEach((z, i) => {
      const x = side * (BUNK.inner + w / 2);
      parts.push(
        box([w, 0.36, BUNK.length], '#5b4431', [x, 0.18, z]),
        box([w - 0.08, 0.2, BUNK.length - 0.08], '#e2d8c4', [x, 0.46, z]),
        box([w - 0.04, 0.12, BUNK.length * 0.62], BLANKETS[(side > 0 ? 0 : 3) + i], [x, 0.54, z - 0.38]),
        box([w * 0.7, 0.14, 0.42], '#f4ecdc', [x, 0.62, z + 0.72], [0.12, 0, 0]),
        ball(0.06, '#ffd9a0', [side * (wall - 0.07), 0.98, z + 0.95], undefined, 'glow'),
      );
    });
  }
  // The board the star chart hangs on
  parts.push(box([1.7, 1.25, 0.05], '#1a1c30', [2.4, 1.85, 5.86]), box([1.8, 1.35, 0.03], BRASS, [2.4, 1.85, 5.875]));
  // Lord Edworthy's desk: letters, a flask and a very long list
  const dx = (DESK.x0 + DESK.x1) / 2;
  parts.push(
    box([DESK.x1 - DESK.x0, 0.06, 0.66], '#7a4a2c', [dx, DESK.top - 0.03, 5.55]),
    box([0.5, DESK.top - 0.06, 0.6], '#5b3620', [DESK.x0 + 0.3, (DESK.top - 0.06) / 2, 5.55]),
    box([0.06, DESK.top - 0.06, 0.6], '#5b3620', [DESK.x1 - 0.05, (DESK.top - 0.06) / 2, 5.55]),
    box([0.24, 0.012, 0.6], '#efe6cf', [dx, DESK.top + 0.006, 5.5]),
    box([0.24, DESK.top, 0.012], '#efe6cf', [dx, DESK.top / 2, 5.2]),
    box([0.24, 0.012, 1], '#efe6cf', [dx, 0.012, 4.95], [0, 0.12, 0]),
    box([0.12, 0.2, 0.06], STEEL, [dx - 0.45, DESK.top + 0.1, 5.6]),
    ball(0.07, '#ffd9a0', [dx + 0.6, DESK.top + 0.3, 5.7], undefined, 'glow'),
    tube(0.015, 0.05, 0.28, BRASS, [dx + 0.6, DESK.top + 0.14, 5.7]),
  );
  return parts;
}

function engineRoom(): Part[] {
  const parts: Part[] = [];
  for (const r of REACTORS) {
    parts.push(
      tube(REACTOR_R, REACTOR_R, 0.5, PLATE, [r.x, 0.25, r.z]),
      tube(REACTOR_R, REACTOR_R, 0.5, PLATE, [r.x, CEILING - 0.25, r.z]),
      tube(0.42, 0.42, CEILING - 1, '#ff9a2e', [r.x, CEILING / 2, r.z], undefined, 'glow'),
      tube(0.24, 0.24, CEILING - 0.98, '#fff0c8', [r.x, CEILING / 2, r.z], undefined, 'glow'),
    );
    for (const y of [0.75, 1.25, 1.75, 2.25, 2.7]) parts.push({ shape: new THREE.TorusGeometry(0.62, 0.07, 8, 24), colour: BRASS, at: [r.x, y, r.z], turn: [Math.PI / 2, 0, 0] });
    for (let i = 0; i < 4; i++) {
      const a = (i + 0.5) * (Math.PI / 2);
      parts.push(tube(0.05, 0.05, CEILING - 1, RIB, [r.x + Math.cos(a) * 0.72, CEILING / 2, r.z + Math.sin(a) * 0.72]));
    }
    const side = Math.sign(r.x);
    parts.push(
      tube(0.16, 0.16, 1.4, RIB, [side * 4.1, 2.6, r.z], [0, 0, Math.PI / 2]),
      ...[7.1, 12.6].flatMap((z) => [1.1, 1.7, 2.3].map((y) => box([0.05, 0.4, 0.9], (z + y) % 2 > 1 ? PANEL : PLATE, [side * 4.47, y, z]))),
      ...[7.1, 12.6].flatMap((z) => [0, 1, 2, 3].map((i) => ball(0.035, i % 3 ? '#6fe39a' : AMBER, [side * 4.43, 1.3, z - 0.3 + i * 0.2], undefined, 'glow'))),
    );
  }
  return parts;
}

export interface ShipDrawing { parts: Part[]; glass: Glass[] }

/** The whole ship but for her legs and ramp, which depend on the ground. */
export function shipParts(): ShipDrawing {
  const glass: Glass[] = [];
  return { glass, parts: [...exterior(), ...shell(glass), ...bridge(), ...galley(), ...bunks(), ...engineRoom()] };
}

/** Bird's legs down to the ground, and the ramp. `groundAt` is the ground's height in the ship frame. */
export function landingParts(groundAt: (x: number, z: number) => number, rampLength: number): Part[] {
  const parts: Part[] = [];
  for (const z of [-12, 8.5]) {
    for (const side of [-1, 1]) {
      const x = side * 3.7;
      const ground = groundAt(x, z);
      const top = -BELLY_T + 0.1;
      const h = top - ground;
      parts.push(
        tube(0.34, 0.24, h * 0.55, PLATE, [x, top - h * 0.27, z]),
        tube(0.15, 0.15, h * 0.6, STEEL, [x, ground + h * 0.3, z]),
        ball(0.3, PLATE_2, [x, ground + h * 0.48, z]),
        ...[-0.55, 0, 0.55, Math.PI].map((a) => box([0.2, 0.18, 1.15], PLATE, [x - Math.sin(a) * 0.55, ground + 0.12, z - Math.cos(a) * 0.55], [0, a, 0])),
      );
    }
  }
  const fall = Math.atan(RAMP_SLOPE);
  const long = (rampLength + 0.25) / Math.cos(fall);
  /** A point on the ramp's surface `l` metres out from the stern. */
  const on = (x: number, l: number, up: number): V3 => [x, -l * RAMP_SLOPE + up, STERN_Z + l];
  parts.push(box([RAMP_HALF * 2, 0.14, long], PLATE, on(0, (rampLength + 0.25) / 2, -0.075), [fall, 0, 0]));
  for (let l = 0.4; l < rampLength; l += 0.5) parts.push(box([RAMP_HALF * 1.8, 0.03, 0.07], RIB, on(0, l, 0.005), [fall, 0, 0]));
  const railed = rampLength - RAMP_RAIL_ABOVE / RAMP_SLOPE;
  for (const side of [-1, 1]) {
    parts.push(box([0.07, 0.03, long * 0.98], AMBER, on(side * (RAMP_HALF - 0.05), rampLength / 2, 0.015), [fall, 0, 0], 'glow'));
    if (railed > 0.5) {
      parts.push(box([0.06, 0.06, railed / Math.cos(fall)], BRASS, on(side * (RAMP_HALF - 0.02), railed / 2, 1), [fall, 0, 0]));
      const posts = Math.max(2, Math.ceil(railed / 1.5) + 1);
      for (let i = 0; i < posts; i++) parts.push(tube(0.03, 0.03, 1, RIB, on(side * (RAMP_HALF - 0.02), (railed * i) / (posts - 1), 0.5)));
    }
  }
  return parts;
}

/** Botty's old sea chest, shut or standing open. */
export function chestParts(open: boolean): Part[] {
  const lid = place([box([1, 0.16, 0.6], '#74502f', [0, 0.08, 0.3]), box([0.6, 0.012, 0.2], '#e8dcc0', [0, 0.166, 0.3])], [0, 0, 0]);
  const m = new THREE.Matrix4().makeTranslation(0, 0.42, -0.3).multiply(new THREE.Matrix4().makeRotationX(open ? -1.9 : 0));
  return place([
    box([1, 0.42, 0.6], '#694628', [0, 0.21, 0]),
    ...[-0.47, 0.47].map((x) => box([0.07, 0.44, 0.62], BRASS, [x, 0.21, 0])),
    box([0.16, 0.14, 0.03], BRASS, [0, 0.3, 0.31]),
    ...lid.map((p) => ({ ...p, shape: p.shape.applyMatrix4(m) })),
    ...(open ? [box([0.44, 0.1, 0.34], '#5a3485', [0, 0.42, 0]), ball(0.05, '#ffcf4a', [0, 0.48, 0], undefined, 'glow')] : []),
  ], [CHEST.x, 0, CHEST.z], 0);
}
