/**
 * shipParts — what The Raven is built of, in the ship frame of
 * `shipLayout.ts`: the hull with real openings for windows, the beak, wings,
 * engines and legs outside, and the rooms inside. Drawing only; every
 * wall and fitting that stops you is placed from the same layout constants
 * the physics reads.
 */
import * as THREE from 'three';
import {
  ANCHOR_BUTTON, BOW_Z, BULKHEADS, BULKHEAD_T, BUNK, BUNKS, BUNK_DOOR, CEILING, CHEST, CONSOLE, CORRIDOR_T, CORRIDOR_X,
  BASIN, COUNTER, DESK, DOOR_H, DOOR_HALF, HOME_BUTTON, HULL_STATIONS, LOG_SCREEN, EPISODE_SCREEN, PILOT_SEAT, RAMP_HALF, RAMP_RAIL_ABOVE, RAMP_SLOPE,
  REACTORS, REACTOR_R, SHOWER, SIDE_CONSOLE, SINK_Z, STERN_Z, STEW_POT_Z, TAVERN_DOOR, TREADMILL, VALVES, WALL_PANEL, WALL_T, WEIGHTS, hullHalfWidthAt,
} from '@/lib/raven/ship/shipLayout';
import { BELLY_T } from '@/lib/raven/ship/berth';
import { FRAME_M, PICTURES, PICTURE_ASPECT } from '@/lib/raven/ship/gallery';
import { tavernDoorParts } from './tavernDoorParts';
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
/** To starboard the tavern door takes the after end of the bridge's window. */
const BRIDGE_WINDOW_STARBOARD: Opening[] = [{ from: 3.2, to: 4.85, low: 1.1, high: 2.85 }];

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
      parts.push(...wallRun({ x: side * p.half, z: p.z }, { x: side * q.half, z: q.z }, side === 1 && i === 4 ? BRIDGE_WINDOW_STARBOARD : RUN_WINDOWS[i], side, glass));
    }
    // Stern wall, either side of the ramp.
    const w = HULL_STATIONS[0].half + WALL_T - RAMP_HALF;
    parts.push(
      box([w, CEILING, WALL_T], PANEL_2, [side * (RAMP_HALF + w / 2), CEILING / 2, STERN_Z + WALL_T / 2]),
      box([w, CEILING, 0.08], HULL, [side * (RAMP_HALF + w / 2), CEILING / 2, STERN_Z + WALL_T + 0.03], undefined, 'hull'),
      box([0.1, DOOR_H, 0.06], AMBER, [side * (RAMP_HALF + 0.12), DOOR_H / 2, STERN_Z + WALL_T + 0.1], undefined, 'glow'),
    );
    // The way home: a big button by the back door.
    if (side === 1) {
      const { x, y } = HOME_BUTTON;
      parts.push(
        box([0.7, 0.86, 0.05], PLATE, [x, y + 0.08, STERN_Z - 0.025]),
        tube(0.17, 0.17, 0.05, BRASS, [x, y, STERN_Z - 0.06], [Math.PI / 2, 0, 0]),
        tube(0.125, 0.135, 0.07, '#ff6a3a', [x, y, STERN_Z - 0.1], [Math.PI / 2, 0, 0], 'glow'),
      );
    }
    // The anchor's button across the doorway from it, on the end of the shower wall.
    else {
      const { x, y, z } = ANCHOR_BUTTON;
      parts.push(
        box([0.05, 0.86, 0.7], PLATE, [x + 0.025, y + 0.08, z]),
        tube(0.17, 0.17, 0.05, BRASS, [x + 0.06, y, z], [0, 0, Math.PI / 2]),
      );
    }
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
  parts.push(...place(tavernDoorParts(), [TAVERN_DOOR.x, 0, TAVERN_DOOR.z], TAVERN_DOOR.turn));
  // The co-pilot's stick, forward on the port console
  parts.push(
    tube(0.025, 0.04, 0.3, '#15110e', [-SIDE_CONSOLE.inner - 0.2, SIDE_CONSOLE.top + 0.13, -13.9], [0, 0, 0.25]),
    ball(0.05, BRASS, [-SIDE_CONSOLE.inner - 0.16, SIDE_CONSOLE.top + 0.29, -13.9]),
  );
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
    box([0.5, 0.02, 0.75], STEEL, [x, t + 0.005, SINK_Z]),
    tube(0.02, 0.02, 0.32, STEEL, [x + 0.28, t + 0.16, SINK_Z]),
    box([0.24, 0.03, 0.03], STEEL, [x + 0.17, t + 0.31, SINK_Z]),
    tube(0.045, 0.035, 0.13, '#bfe4ee', [x - 0.33, t + 0.065, SINK_Z + 0.2]),
    // Stove, a ring alight and a kettle
    box([0.62, 0.04, 1.05], '#171310', [x, t + 0.02, -6.2]),
    { shape: new THREE.TorusGeometry(0.12, 0.022, 6, 20), colour: '#59b4ff', at: [x, t + 0.05, -5.95], turn: [Math.PI / 2, 0, 0], finish: 'glow' },
    ball(0.17, '#b0562c', [x, t + 0.2, -5.95], [1, 0.85, 1]),
    tube(0.03, 0.05, 0.2, '#b0562c', [x - 0.2, t + 0.24, -5.95], [0, 0, 0.9]),
    // The stew pot everyone shares, and its ladle
    tube(0.23, 0.2, 0.28, STEEL, [x, t + 0.18, STEW_POT_Z]),
    tube(0.21, 0.21, 0.02, '#b0702c', [x, t + 0.315, STEW_POT_Z]),
    tube(0.012, 0.012, 0.36, BRASS, [x + 0.1, t + 0.42, STEW_POT_Z + 0.05], [0, 0, -0.5]),
    // Bread bin, jars and mugs
    box([0.4, 0.26, 0.5], '#8a6238', [x + 0.05, t + 0.13, -4.6]),
  ];
  ['#7fae5a', '#c96a3a', '#d9b45a'].forEach((c, i) => parts.push(tube(0.07, 0.07, 0.2, c, [x + 0.15, t + 0.1, -7.5 + i * 0.22])));
  for (let i = 0; i < 6; i++) parts.push(box([0.02, 0.6, 0.78], i % 2 ? '#6a5039' : '#614832', [COUNTER.x0 - 0.01, 0.45, COUNTER.z0 + 0.47 + i * 0.93]));
  // Seven mugs, one for each berth
  for (let i = 0; i < 7; i++) parts.push(tube(0.045, 0.04, 0.1, ['#c9543a', '#d9b45a', '#5fae7a', '#5a8fc9', '#a06ac0', '#e0d6c4', '#d98a4a'][i], [COUNTER.x0 + 0.13 + (i % 2) * 0.14, t + 0.05, -5.5 + Math.floor(i / 2) * 0.17]));
  // Dan's flower, in a slipper
  const fz = -3.75;
  parts.push(
    box([0.28, 0.07, 0.13], '#8a4a6a', [x, t + 0.035, fz]),
    tube(0.008, 0.008, 0.26, '#4f9a4a', [x, t + 0.18, fz]),
    ball(0.045, '#ffd45a', [x, t + 0.33, fz], undefined, 'glow'),
    ...Array.from({ length: 6 }, (_, i) => ball(0.045, '#e07ac8', [x + Math.cos(i * 1.047) * 0.07, t + 0.33, fz + Math.sin(i * 1.047) * 0.07], [1, 0.45, 1])),
  );
  return parts;
}

/** Where the crew's table used to be: a treadmill, a rack of weights and a mat. */
function gym(): Part[] {
  const { x, half, z0, z1, rail, top } = TREADMILL;
  const long = z1 - z0;
  const mid = (z0 + z1) / 2;
  const wall = hullHalfWidthAt(-4);
  const parts: Part[] = [
    // The belt lies almost flush, so you walk straight onto it.
    box([half * 2 + 0.16, 0.05, long], '#1b1612', [x, 0.025, mid]),
    box([half * 2 - 0.12, 0.012, long - 0.16], '#2f2a27', [x, 0.057, mid]),
    ...Array.from({ length: 7 }, (_, i) => box([half * 2 - 0.12, 0.004, 0.03], '#5b544e', [x, 0.065, z0 + 0.3 + i * 0.28])),
    ...[-1, 1].flatMap((s) => [
      box([0.07, 0.07, long], STEEL, [x + s * (half + 0.03), 0.05, mid]),
      tube(0.03, 0.03, top, STEEL, [x + s * half, top / 2, z0 + rail / 2]),
      tube(0.025, 0.025, 0.75, STEEL, [x + s * half, top - 0.18, z0 + 0.45], [Math.PI / 2, 0, 0]),
    ]),
    ...tilt([box([half * 2 + 0.06, 0.05, 0.3], '#1b1612'), ...instruments(half * 2, 2)], 0.5, [x, top, z0 + rail / 2]),
    // The mat
    box([1.1, 0.03, 0.7], '#3a6d74', [-2.75, 0.015, -3.1]),
    tube(0.09, 0.09, 0.7, '#8a4a6a', [-3.55, 0.09, -2.35], [0, 0, Math.PI / 2]),
  ];
  // Weights, three shelves of pairs
  const { x1, z0: a, z1: b, top: high } = WEIGHTS;
  const w = wall + x1;
  const cx = x1 - w / 2;
  for (const z of [a + 0.04, b - 0.04]) parts.push(box([w, high, 0.07], RIB, [cx, high / 2, z]));
  for (let row = 0; row < 3; row++) {
    const y = 0.22 + row * 0.32;
    parts.push(box([w, 0.04, b - a], PLATE, [cx, y, (a + b) / 2]));
    for (let i = 0; i < 4; i++) {
      const z = a + 0.32 + i * 0.39;
      const r = 0.1 - row * 0.02;
      parts.push(tube(0.022, 0.022, 0.32, STEEL, [cx, y + 0.02 + r, z], [0, 0, Math.PI / 2]));
      for (const s of [-1, 1]) parts.push(tube(r, r, 0.09, ['#23201e', '#7a2f2a', '#2f5a7a'][row], [cx + s * 0.12, y + 0.02 + r, z], [0, 0, Math.PI / 2]));
    }
  }
  return parts;
}

const TILE = '#5f7f86';
const TILE_2 = '#52707a';
/** The port half of the engine room: a tiled washroom with one good hot shower. */
function shower(): Part[] {
  const { x, t, door, stall, opening } = SHOWER;
  const wall = hullHalfWidthAt(10);
  const parts: Part[] = [];
  // Never divide a named value in the head of a `for…of`: if the minifier calls it `of`, Vite cannot read the build.
  const fore = 6 + BULKHEAD_T / 2;
  for (const [a, b] of [[fore, door.from], [door.to, STERN_Z]]) {
    parts.push(
      box([t / 2, CEILING, b - a], PANEL, [x + t / 4, CEILING / 2, (a + b) / 2]),
      box([t / 2, CEILING, b - a], TILE, [x - t / 4, CEILING / 2, (a + b) / 2]),
      box([0.02, 0.05, b - a - 0.3], AMBER_DIM, [x + t / 2 + 0.01, 1.2, (a + b) / 2], undefined, 'glow'),
    );
  }
  for (const z of [door.from, door.to]) parts.push(box([t + 0.1, CEILING, 0.1], RIB, [x, CEILING / 2, z]));
  parts.push(box([t + 0.08, CEILING - DOOR_H, door.to - door.from], RIB, [x, (CEILING + DOOR_H) / 2, (door.from + door.to) / 2]));
  // Tiles underfoot and up the hull side
  const width = wall + x - t / 2;
  const cx = x - t / 2 - width / 2;
  for (let i = 0; i < 6; i++) for (let k = 0; k < 16; k++) {
    parts.push(box([width / 6 - 0.02, 0.014, 0.48], (i + k) % 2 ? TILE : TILE_2, [cx - width / 2 + ((i + 0.5) * width) / 6, 0.008, 6.2 + k * 0.49]));
  }
  for (let row = 0; row < 5; row++) for (let k = 0; k < 16; k++) {
    parts.push(box([0.03, 0.38, 0.46], (row + k) % 5 ? TILE_2 : '#7fa5aa', [-wall + 0.02, 0.24 + row * 0.42, 6.36 + k * 0.49]));
  }
  // Basin and mirror
  const bz = (BASIN.z0 + BASIN.z1) / 2;
  const bw = wall + BASIN.x1;
  parts.push(
    box([bw, 0.1, BASIN.z1 - BASIN.z0], '#d8d2c4', [-wall + bw / 2, BASIN.top - 0.05, bz]),
    ball(0.2, '#8fb0b4', [-wall + bw / 2, BASIN.top, bz], [1, 0.25, 1.3]),
    box([bw * 0.8, BASIN.top - 0.1, 0.8], '#5b4431', [-wall + bw * 0.4, (BASIN.top - 0.1) / 2, bz]),
    tube(0.018, 0.018, 0.22, BRASS, [-wall + 0.12, BASIN.top + 0.11, bz]),
    box([0.03, 0.8, 0.8], '#a9c6cc', [-wall + 0.06, 1.75, bz]),
    box([0.02, 0.9, 0.9], BRASS, [-wall + 0.045, 1.75, bz]),
    ball(0.06, '#ffd9a0', [-wall + 0.12, 2.3, bz], undefined, 'glow'),
  );
  // Towels, one for each berth, on a warm rail
  parts.push(tube(0.02, 0.02, 2.44, BRASS, [-wall + 0.14, 1.75, 9.87], [Math.PI / 2, 0, 0]));
  for (let i = 0; i < BLANKETS.length; i++) parts.push(box([0.05, 0.62, 0.26], BLANKETS[i], [-wall + 0.14, 1.45, 8.85 + i * 0.34]));
  // The stall: a screen, a tray, the head and its taps
  const sx = (-wall + opening) / 2;
  const mid = (stall + STERN_Z) / 2;
  const deep = STERN_Z - stall;
  parts.push(
    box([wall + opening, 2.1, 0.05], '#9fc3c8', [sx, 1.05, stall]),
    box([0.06, 2.15, 0.08], BRASS, [opening, 1.07, stall]),
    box([width, 0.03, deep], '#cfd6d2', [cx, 0.024, mid]),
    tube(0.07, 0.07, 0.01, '#23201e', [cx, 0.044, mid]),
    tube(0.025, 0.025, 2.2, BRASS, [SHOWER_HEAD[0], 1.35, STERN_Z - 0.1]),
    tube(0.025, 0.025, 0.6, BRASS, [SHOWER_HEAD[0], 2.45, STERN_Z - 0.38], [Math.PI / 2, 0, 0]),
    tube(0.05, 0.16, 0.1, BRASS, SHOWER_HEAD),
    ...[-0.18, 0.18].map((d) => ball(0.06, d < 0 ? '#c9543a' : '#5a8fc9', [SHOWER_HEAD[0] + d, 1.2, STERN_Z - 0.1])),
  );
  return parts;
}
export const SHOWER_HEAD: V3 = [-3.4, 2.4, STERN_Z - 0.68];

const BLANKETS = ['#8a3a34', '#3f6a8a', '#5a7a3a', '#8a6a2c', '#6a4a8a', '#3a7a72', '#8a5a78'];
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
  }
  for (const { id, side, z } of BUNKS) {
    const x = side * (BUNK.inner + w / 2);
    parts.push(
      box([w, 0.36, BUNK.length], '#5b4431', [x, 0.18, z]),
      box([w - 0.08, 0.2, BUNK.length - 0.08], '#e2d8c4', [x, 0.46, z]),
      box([w - 0.04, 0.12, BUNK.length * 0.62], BLANKETS[Number(id.slice(4))], [x, 0.54, z - BUNK.length * 0.18]),
      box([w * 0.7, 0.14, 0.42], '#f4ecdc', [x, 0.62, z + BUNK.length / 2 - 0.32], [0.12, 0, 0]),
      ball(0.06, '#ffd9a0', [side * (wall - 0.07), 0.98, z + BUNK.length / 2 - 0.1], undefined, 'glow'),
    );
  }
  // The board the star chart hangs on
  parts.push(box([1.7, 1.25, 0.05], '#1a1c30', [2.4, 1.85, 5.86]), box([1.8, 1.35, 0.03], BRASS, [2.4, 1.85, 5.875]));
  // The DWMW screen's frame. Its picture is drawn separately.
  const e = EPISODE_SCREEN;
  parts.push(
    box([e.width + 0.16, e.height + 0.16, 0.05], BRASS, [e.x, e.y, e.z + 0.025]),
    box([e.width + 0.04, e.height + 0.04, 0.03], '#0c0805', [e.x, e.y, e.z + 0.045]),
  );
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

/** The frames of the pictures on her walls, each with a small lamp over it. `Gallery` draws the pictures. */
function pictureFrames(): Part[] {
  return PICTURES.flatMap(({ x, y, z, turn, width }) => {
    const height = width / PICTURE_ASPECT;
    const edge = FRAME_M * 2;
    const top = height / 2 + FRAME_M;
    return place([
      box([width + edge, height + edge, 0.05], BRASS, [0, 0, 0.025]),
      box([width + 0.03, height + 0.03, 0.01], '#0c0805', [0, 0, 0.051]),
      tube(0.012, 0.012, 0.12, BRASS, [0, top + 0.04, 0.06], [Math.PI / 2, 0, 0]),
      tube(0.028, 0.028, width * 0.36, BRASS, [0, top + 0.04, 0.12], [0, 0, Math.PI / 2]),
      box([width * 0.32, 0.012, 0.03], '#ffd9a0', [0, top + 0.012, 0.12], undefined, 'glow'),
    ], [x, y, z], turn);
  });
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
      ...[1.1, 1.7, 2.3].map((y) => box([0.05, 0.4, 0.9], (r.z + y) % 2 > 1 ? PANEL : PLATE, [side * 4.47, y, r.z])),
      ...[0, 1, 2, 3].map((i) => ball(0.035, i % 3 ? '#6fe39a' : AMBER, [side * 4.43, 1.3, r.z - 0.3 + i * 0.2], undefined, 'glow')),
    );
  }
  // The valve board: three wheels, their gauges and the pipes they mind
  const v = VALVES;
  const depth = hullHalfWidthAt(13) - v.x0;
  const cz = (v.z0 + v.z1) / 2;
  parts.push(
    box([depth, v.top, v.z1 - v.z0], PLATE, [v.x0 + depth / 2, v.top / 2, cz]),
    box([0.02, 0.05, v.z1 - v.z0 - 0.1], AMBER, [v.x0 - 0.012, 0.6, cz], undefined, 'glow'),
    tube(0.1, 0.1, v.z1 - v.z0, RIB, [v.x0 + 0.2, v.top + 0.1, cz], [Math.PI / 2, 0, 0]),
  );
  for (let i = 0; i < 3; i++) {
    const z = v.z0 + 0.25 + i * 0.45;
    parts.push(
      { shape: new THREE.TorusGeometry(0.14, 0.025, 6, 18), colour: ['#b0402c', BRASS, '#3f6a8a'][i], at: [v.x0 - 0.1, 1.05, z], turn: [0, Math.PI / 2, 0] },
      ...[0, Math.PI / 2].map((a) => box([0.02, 0.26, 0.025], STEEL, [v.x0 - 0.1, 1.05, z], [a, 0, 0])),
      tube(0.02, 0.02, 0.12, STEEL, [v.x0 - 0.05, 1.05, z], [0, 0, Math.PI / 2]),
      tube(0.12, 0.12, 0.04, BRASS, [v.x0 - 0.01, 1.5, z], [0, 0, Math.PI / 2]),
      tube(0.1, 0.1, 0.045, '#fff0c8', [v.x0 - 0.015, 1.5, z], [0, 0, Math.PI / 2], 'glow'),
      box([0.012, 0.09, 0.014], '#1b0f05', [v.x0 - 0.045, 1.53, z], [0.5 - i * 0.4, 0, 0], 'glow'),
    );
  }
  parts.push(...wallPanels());
  return parts;
}

/** The two crew posts on the shower wall: air tanks for life support, and the engineer's levers. */
function wallPanels(): Part[] {
  const { x0, x1, top, life, engines } = WALL_PANEL;
  const deep = x1 - x0;
  const parts: Part[] = [];
  for (const { z0, z1 } of [life, engines]) {
    const cz = (z0 + z1) / 2;
    parts.push(
      box([deep, top, z1 - z0], PLATE, [x0 + deep / 2, top / 2, cz]),
      box([0.02, 0.05, z1 - z0 - 0.1], AMBER, [x1 + 0.012, 0.55, cz], undefined, 'glow'),
      box([0.02, 0.46, z1 - z0 - 0.3], '#1b0f05', [x1 + 0.01, 1.56, cz]),
    );
  }
  // Four air tanks, and a level for each
  for (let i = 0; i < 4; i++) {
    const z = life.z0 + 0.25 + i * 0.3;
    const level = [0.3, 0.24, 0.33, 0.2][i];
    parts.push(
      tube(0.11, 0.11, 0.55, ['#5a8fc9', '#5a8fc9', '#5fae7a', '#5fae7a'][i], [x1 + 0.06, 0.95, z]),
      ball(0.11, STEEL, [x1 + 0.06, 1.22, z], [1, 0.6, 1]),
      box([0.02, level, 0.1], i < 2 ? '#7fc4ff' : '#6fe39a', [x1 + 0.022, 1.38 + level / 2, z], undefined, 'glow'),
    );
  }
  // Three levers and the dials they answer to
  for (let i = 0; i < 3; i++) {
    const z = engines.z0 + 0.3 + i * 0.4;
    parts.push(
      box([0.02, 0.4, 0.07], '#1b0f05', [x1 + 0.01, 1, z]),
      tube(0.016, 0.016, 0.26, STEEL, [x1 + 0.12, 1.06, z], [0, 0, -1.1]),
      ball(0.045, ['#b0402c', BRASS, '#b0402c'][i], [x1 + 0.23, 1.12, z]),
      tube(0.14, 0.14, 0.03, BRASS, [x1 + 0.02, 1.56, z], [0, 0, Math.PI / 2]),
      tube(0.12, 0.12, 0.035, '#fff0c8', [x1 + 0.022, 1.56, z], [0, 0, Math.PI / 2], 'glow'),
      box([0.012, 0.1, 0.014], '#1b0f05', [x1 + 0.045, 1.59, z], [0.7 - i * 0.5, 0, 0], 'glow'),
    );
  }
  return parts;
}

export interface ShipDrawing { parts: Part[]; glass: Glass[] }

/** The whole ship but for her legs and ramp, which depend on the ground. */
export function shipParts(): ShipDrawing {
  const glass: Glass[] = [];
  return { glass, parts: [...exterior(), ...shell(glass), ...bridge(), ...galley(), ...gym(), ...bunks(), ...engineRoom(), ...shower(), ...pictureFrames()] };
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

/** In the air: the ramp folded up as the stern door, and fire at both engines. */
export function flyingParts(): Part[] {
  return [
    box([RAMP_HALF * 2 + 0.1, CEILING, WALL_T * 0.7], PLATE, [0, CEILING / 2, STERN_Z + WALL_T / 2]),
    ...[0.5, 1.1, 1.7, 2.3, 2.9].map((y) => box([RAMP_HALF * 1.8, 0.07, WALL_T * 0.7 + 0.06], RIB, [0, y, STERN_Z + WALL_T / 2])),
    ...[-1, 1].flatMap((side) => [
      { shape: new THREE.ConeGeometry(0.72, 4.6, 16), colour: '#ff8a2a', at: [side * 6.5, 1.2, 16.2] as V3, turn: [Math.PI / 2, 0, 0] as V3, finish: 'glow' as const },
      { shape: new THREE.ConeGeometry(0.4, 2.8, 12), colour: '#fff0c8', at: [side * 6.5, 1.2, 15.45] as V3, turn: [Math.PI / 2, 0, 0] as V3, finish: 'glow' as const },
      box([0.1, DOOR_H, 0.04], AMBER, [side * (RAMP_HALF - 0.1), DOOR_H / 2, STERN_Z - 0.02], undefined, 'glow'),
    ]),
  ];
}

/** Where the anchor's chain comes out, under the stern to port, clear of the ramp and the legs. */
const HAWSE = { x: -2.6, z: 11.5 } as const;
/** How far below her belly it hangs in space (m). */
const ANCHOR_HANGS_M = 7;

/** An anchor standing on its crown at `at`, 1.5 m tall. */
const anchorShape = (at: V3): Part[] => place([
  tube(0.07, 0.09, 1.3, STEEL, [0, 0.75, 0]),
  box([0.75, 0.09, 0.09], BRASS, [0, 1.15, 0]),
  { shape: new THREE.TorusGeometry(0.13, 0.035, 8, 18), colour: BRASS, at: [0, 1.5, 0] },
  { shape: new THREE.TorusGeometry(0.6, 0.08, 8, 20, Math.PI), colour: STEEL, at: [0, 0.68, 0], turn: [0, 0, Math.PI] },
  ...[-1, 1].map((side) => ({ shape: new THREE.ConeGeometry(0.17, 0.36, 4), colour: STEEL, at: [side * 0.6, 0.8, 0] as V3 })),
], at);

/** The button's lamp, and the anchor on its chain while it is down. `groundAt` is null in space. */
export function anchorParts(down: boolean, groundAt: ((x: number, z: number) => number) | null): Part[] {
  const b = ANCHOR_BUTTON;
  const lamp = tube(0.125, 0.135, 0.07, down ? '#5fe08a' : '#ff6a3a', [b.x + 0.1, b.y, b.z], [0, 0, -Math.PI / 2], 'glow');
  if (!down) return [lamp];
  const { x, z } = HAWSE;
  const foot = groundAt ? groundAt(x, z) - 0.25 : -BELLY_T - ANCHOR_HANGS_M;
  const top = -BELLY_T + 0.1;
  const links = Math.max(1, Math.round((top - foot - 1.6) / 0.24));
  return [
    lamp,
    tube(0.26, 0.26, 0.14, BRASS, [x, top - 0.08, z]),
    ...Array.from({ length: links }, (_, i): Part => ({
      shape: new THREE.TorusGeometry(0.11, 0.03, 6, 12), colour: STEEL, scale: [0.75, 1.35, 1],
      at: [x, foot + 1.72 + ((top - foot - 1.72) * i) / links, z], turn: [0, i % 2 ? Math.PI / 2 : 0, 0],
    })),
    ...anchorShape([x, foot, z]),
  ];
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
