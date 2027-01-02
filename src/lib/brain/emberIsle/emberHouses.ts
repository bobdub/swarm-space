/**
 * emberHouses — the houses of Ember's Brew, as numbers: walls, openings,
 * floors, stairs and what stands inside. The drawing
 * (`components/brain/emberHouseParts.ts`) and the ground underfoot
 * (`emberHouseDecks` below) both come from here, so a wall you see is a wall
 * you meet. Where each stands and its size are its outline on the plan
 * (`EMBER_TRACES`).
 *
 * A house's own frame: x to the right as you look at its front, z out of the
 * front door, y up from the ground floor, in metres, from the middle.
 */
import type { Vec3 } from '../earth';
import { DECK_STEP_UP, type DeckSurface } from '../sea/deckSupport';
import { groundElevationAt } from '../groundHeight';
import { FLOOR_RISE_M, type SolidBox } from '@/lib/world/structureShape';
import { pushOutOfBoxes } from '@/lib/world/structureDeck';
import { floorBulge, normalToSite, siteToNormal, structureFrame, yawFacing, type StructureFrame } from '@/lib/world/structureFrame';
import { EMBER_ISLE_NORTH, EMBER_TRACES, planMetres, planNormal, type PlanPoint } from './emberIslePlan';

export type Side = 'front' | 'back' | 'left' | 'right';
/** A doorway (`sill` 0) or window: its middle along the wall (x, or z on a side wall), and its height span over its floor. */
export interface Opening { side: Side; at: number; half: number; sill: number; top: number; level: number }
/** Straight stairs along the back wall, from the floor `level` to the next: they start at x and climb towards +x. */
export interface Stair { x: number; z: number; run: number; width: number; level: number }
export type FurnitureKind = 'counter' | 'stool' | 'table' | 'chair' | 'bed' | 'fireplace' | 'shelf' | 'barrel' | 'jars' | 'hide' | 'bales' | 'flowers' | 'basket' | 'stove'
  // The relics kept indoors (Embers Relics).
  | 'bow' | 'spellbook' | 'backpack' | 'leaves' | 'chess' | 'beer' | 'sandwich' | 'recipe' | 'notes' | 'hat';
/** `turn` is anticlockwise from facing the front (quarter turns); `length` stretches a counter or a shelf. */
export interface Furniture { kind: FurnitureKind; x: number; z: number; turn?: 0 | 1 | 2 | 3; length?: number; level?: number }

export interface EmberHouse {
  /** Its outline's id on the plan. */
  id: string;
  /** Which way its front looks on the plan. */
  faces: 'up' | 'down';
  halfW: number;
  halfD: number;
  floors: number;
  /** Floor to floor (m). */
  storeyM: number;
  wallT: number;
  /** Height of the roof's ridge over the walls, which runs along x. */
  roofM: number;
  colors: { wall: string; trim: string; roof: string; floor: string };
  openings: readonly Opening[];
  stairs: readonly Stair[];
  furniture: readonly Furniture[];
  /** Walls inside: a solid box on the ground floor, the full height. */
  partitions: readonly { x0: number; x1: number; z0: number; z1: number }[];
  /** A roofed porch before the front door, this deep and half this wide. */
  porch?: { depth: number; half: number; x: number };
  /** Where a lamp hangs, over the ground floor. */
  lamp?: Vec3;
}

const door = (side: Side, at: number, half = 0.6, top = 2.15): Opening => ({ side, at, half, sill: 0, top, level: 0 });
const pane = (side: Side, at: number, level = 0, half = 0.55): Opening => ({ side, at, half, sill: 0.95, top: 2, level });

function footprint(id: string): { at: PlanPoint; halfW: number; halfD: number } {
  const p = EMBER_TRACES.find((t) => t.id === id)!.points, [a, , c] = p.map(planMetres);
  return {
    at: [(p[0][0] + p[2][0]) / 2, (p[0][1] + p[2][1]) / 2],
    halfW: (c[0] - a[0]) / 2, halfD: (a[1] - c[1]) / 2,
  };
}
const house = (h: Omit<EmberHouse, 'halfW' | 'halfD' | 'stairs' | 'partitions' | 'floors' | 'wallT'> & Partial<EmberHouse>): EmberHouse => {
  const { halfW, halfD } = footprint(h.id);
  return { floors: 1, wallT: 0.25, stairs: [], partitions: [], ...h, halfW, halfD };
};
const chairs = (x: number, z: number): Furniture[] => [{ kind: 'table', x, z }, { kind: 'chair', x: x - 1, z, turn: 1 }, { kind: 'chair', x: x + 1, z, turn: 3 }];

export const EMBER_HOUSES: readonly EmberHouse[] = [
  // Potions of Ale: the counter and its stools, a stockroom behind, and a back door towards the stream and the grave.
  house({
    id: 'bar-floor', faces: 'up', storeyM: 3.4, roofM: 2.6,
    colors: { wall: '#a3764a', trim: '#4a3420', roof: '#5a3b2a', floor: '#6b4a2b' },
    openings: [
      door('front', 0, 0.8, 2.4), door('back', -5.6),
      pane('front', -4.6, 0, 0.8), pane('front', 4.6, 0, 0.8), pane('left', 1.8), pane('right', 1.8), pane('back', 3.5),
    ],
    partitions: [{ x0: -3.2, x1: 5.4, z0: -2.8, z1: -2.65 }, { x0: -3.35, x1: -3.2, z0: -4.55, z1: -2.65 }],
    furniture: [
      { kind: 'counter', x: 1, z: -0.9, length: 6.4 }, { kind: 'shelf', x: 1, z: -2.45, length: 6.4 },
      ...[-1.4, 0.2, 1.8, 3.4].map((x): Furniture => ({ kind: 'stool', x, z: 0 })),
      { kind: 'beer', x: 2.6, z: -0.78 }, { kind: 'sandwich', x: 0.3, z: -0.78 }, { kind: 'chess', x: -4.8, z: 0.6 }, { kind: 'stove', x: 6.85, z: -1.4, turn: 3 },
      { kind: 'recipe', x: -7.17, z: 3.5, turn: 1 }, { kind: 'notes', x: 7.17, z: 3.6, turn: 3 }, { kind: 'hat', x: 1.7, z: 4.53, turn: 2 },
      ...chairs(-4.6, 3), ...chairs(4.4, 2.9), ...chairs(-4.8, 0.6),
      { kind: 'fireplace', x: -6.85, z: -1.2, turn: 1 },
      { kind: 'barrel', x: -2.4, z: -4 }, { kind: 'barrel', x: -1.5, z: -4 }, { kind: 'barrel', x: 0.6, z: -4 }, { kind: 'barrel', x: 6.7, z: -4 },
      // Where Cliff sleeps, ashore.
      { kind: 'bed', x: 3.2, z: -3.8, turn: 1 },
    ],
    lamp: [0, 2.7, 1.2],
  }),
  // Jill's: one flight of stairs, wooden floors, a painting of a sandy shore over the fire, a back door.
  house({
    id: 'jill-house', faces: 'down', floors: 2, storeyM: 2.8, roofM: 2.2,
    colors: { wall: '#e6dcc0', trim: '#7a5230', roof: '#7d4a3a', floor: '#a87443' },
    openings: [
      door('front', 0.8), door('back', -4.2, 0.5), pane('front', -2.6), pane('front', 3.4), pane('right', 0.8), pane('left', 2.4),
      pane('front', -2.6, 1), pane('front', 0.8, 1), pane('front', 3.4, 1), pane('right', 0.6, 1), pane('left', 0.6, 1),
    ],
    stairs: [{ x: -2.7, z: -3.04, run: 4.4, width: 1.1, level: 0 }],
    furniture: [
      { kind: 'fireplace', x: -4.7, z: 0, turn: 1 }, { kind: 'chair', x: -3.1, z: 0.6, turn: 3 }, ...chairs(3.2, 1.2),
      // Her own bed, the children's, and two for guests of the bar.
      ...[-4.2, -2.1, 0, 2.1, 4.2].map((x): Furniture => ({ kind: 'bed', x, z: 1.9, level: 1 })), { kind: 'basket', x: 2.2, z: 2.9 },
    ],
    lamp: [0, 2.2, 0.8],
  }),
  // Farmer Bill's: the porch with a chair to look at the mountain from.
  house({
    id: 'farm-house', faces: 'up', storeyM: 2.8, roofM: 2.2,
    colors: { wall: '#d9c79a', trim: '#5a4030', roof: '#8a3f2c', floor: '#8c6239' },
    openings: [door('front', 0), pane('front', -3.4), pane('front', 3.4), pane('left', 0), pane('right', 1.4), pane('back', 1.6)],
    porch: { depth: 2.1, half: 3, x: 0 },
    furniture: [
      { kind: 'fireplace', x: 5.4, z: -1.2, turn: 3 }, ...chairs(2.6, 1.9), { kind: 'bed', x: -4.8, z: -2.8 }, { kind: 'bed', x: -2.6, z: -2.8 },
      { kind: 'basket', x: 4.8, z: 3.2 }, { kind: 'shelf', x: 1.6, z: -3.85, length: 2 },
    ],
    lamp: [0, 2.2, 0],
  }),
  // Sue's: a hut, a chimney to match, and blueberries.
  house({
    id: 'sue-hut', faces: 'down', storeyM: 2.5, roofM: 1.8,
    colors: { wall: '#8d95a8', trim: '#4a3a5a', roof: '#4d5a86', floor: '#8c6239' },
    openings: [door('front', 0), pane('front', -2.2, 0, 0.45), pane('front', 2.2, 0, 0.45), pane('right', 0.4, 0, 0.45)],
    furniture: [
      { kind: 'fireplace', x: -3, z: -0.4, turn: 1 }, { kind: 'bed', x: 2.5, z: -1.5 }, { kind: 'chair', x: -1.6, z: -0.4, turn: 3 },
      { kind: 'basket', x: -2.8, z: 2 }, { kind: 'basket', x: 1.3, z: -2.2 }, { kind: 'shelf', x: -0.8, z: -2.42, length: 1.8 },
    ],
    lamp: [0, 1.95, 0.2],
  }),
  // Her shed: the cowhide, the bow Jack was buried without, her book of spells, the perfect backpack and leaf drying.
  house({
    id: 'sue-shed', faces: 'down', storeyM: 2.3, roofM: 1.1, wallT: 0.15,
    colors: { wall: '#7a5a3a', trim: '#4a3420', roof: '#5b5148', floor: '#5b4028' },
    openings: [door('front', 0, 0.55, 2), pane('right', 0, 0, 0.35)],
    furniture: [
      { kind: 'hide', x: -1.2, z: -1.3 }, { kind: 'shelf', x: 1, z: -1.5, length: 1.8 },
      { kind: 'bow', x: -2.22, z: 0.5, turn: 1 }, { kind: 'spellbook', x: 1.75, z: 1.1, turn: 3 }, { kind: 'backpack', x: -1.75, z: 1.35, turn: 2 }, { kind: 'leaves', x: 0, z: -0.3 },
    ],
    lamp: [0, 1.85, 0.6],
  }),
  // The scarecrow's: three floors, and not a soul lives there, not even a mouse.
  house({
    id: 'mansion-floor', faces: 'down', floors: 3, storeyM: 3, roofM: 3.2, wallT: 0.3,
    colors: { wall: '#77707c', trim: '#2e2836', roof: '#393444', floor: '#5c4a3e' },
    openings: [
      door('front', 0, 0.9, 2.5), door('back', -6.4),
      ...[0, 1, 2].flatMap((level) => [
        ...(level ? [-6, -3, 0, 3, 6] : [-6, -3, 3, 6]).map((x) => pane('front', x, level)),
        pane('left', 1, level), pane('right', 1, level),
      ]),
    ],
    stairs: [{ x: -3, z: -3.9, run: 5, width: 1.2, level: 0 }, { x: -3, z: -3.9, run: 5, width: 1.2, level: 1 }],
    furniture: [
      { kind: 'fireplace', x: 7.45, z: -1.4, turn: 3 }, { kind: 'fireplace', x: -7.45, z: -1.4, turn: 1 }, ...chairs(3.6, 1.2), { kind: 'flowers', x: 3.6, z: 1.2 },
      { kind: 'bed', x: 6.6, z: 2.6, level: 1 }, { kind: 'bed', x: -6.6, z: 2.6, level: 1 }, { kind: 'chair', x: 0, z: 2.4, turn: 0, level: 2 },
    ],
  }),
  // The old barn.
  house({
    id: 'well-barn', faces: 'down', storeyM: 3.2, roofM: 2.4, wallT: 0.2,
    colors: { wall: '#8f3a2c', trim: '#e6dcc0', roof: '#4a4038', floor: '#6b5232' },
    openings: [door('front', 0, 1.2, 2.7), pane('left', 0), pane('right', 0)],
    furniture: [{ kind: 'bales', x: -2.4, z: -1.7 }, { kind: 'bales', x: 2.5, z: -1.8 }, { kind: 'barrel', x: 0.4, z: -2.1 }],
  }),
  // Cane's: a puff of smoke from the chimney, the door broken in, mason jars on the floor.
  house({
    id: 'cane-cottage', faces: 'up', storeyM: 2.5, roofM: 1.9,
    colors: { wall: '#9a8a6a', trim: '#4a3420', roof: '#6a5a3a', floor: '#7a5a3a' },
    openings: [door('front', -1.6), pane('front', 1.8), pane('left', 0.6), pane('right', 1.2)],
    furniture: [
      { kind: 'fireplace', x: 3.7, z: -0.8, turn: 3 }, { kind: 'bed', x: -3.2, z: -2 }, ...chairs(0.6, -1.4), { kind: 'jars', x: 0.4, z: 1.2 },
      { kind: 'shelf', x: 1.4, z: -2.9, length: 2.4 },
    ],
    lamp: [0, 1.95, 0],
  }),
  // Poe and Rose's, past the corn and the wheat: solid as a storm at sea, tidy and clean.
  house({
    id: 'poe-cabin', faces: 'up', storeyM: 2.6, roofM: 2,
    colors: { wall: '#8a6238', trim: '#4a3420', roof: '#5a4a34', floor: '#a87443' },
    openings: [door('front', 0.8), pane('front', -2.4), pane('front', 3.4, 0, 0.45), pane('left', 0.6), pane('right', 1.4)],
    furniture: [
      { kind: 'fireplace', x: 4.25, z: -1.2, turn: 3 }, { kind: 'bed', x: -3.6, z: -2.2 }, ...chairs(-0.4, -1.6), { kind: 'flowers', x: -0.4, z: -1.6 }, { kind: 'basket', x: -4, z: 2.6 },
    ],
    lamp: [0, 2.05, 0.4],
  }),
];

/** Width, depth and height of what stops a walker; the rest is stepped round. */
const SOLID: Partial<Record<FurnitureKind, Vec3>> = {
  counter: [1, 0.7, 1.1], shelf: [1, 0.35, 1.9], table: [1.1, 1, 0.75], bed: [1.4, 2.1, 0.55], fireplace: [1.8, 0.7, 2.2], barrel: [0.75, 0.75, 1], bales: [1.5, 1.2, 1.3], hide: [1.2, 0.5, 1.6], stove: [1, 0.8, 1], spellbook: [0.5, 0.4, 1],
};

/** A wall's drawn parts between and round its openings: spans along it and up, on one floor. */
export function wallPieces(length: number, height: number, openings: readonly Opening[]): { a0: number; a1: number; y0: number; y1: number }[] {
  const cuts = [...new Set([-length / 2, length / 2, ...openings.flatMap((o) => [o.at - o.half, o.at + o.half])])].sort((a, b) => a - b);
  const out: { a0: number; a1: number; y0: number; y1: number }[] = [];
  for (let i = 1; i < cuts.length; i++) {
    const [a0, a1] = [cuts[i - 1], cuts[i]];
    const hole = openings.find((o) => o.at - o.half < (a0 + a1) / 2 && o.at + o.half > (a0 + a1) / 2);
    if (!hole) out.push({ a0, a1, y0: 0, y1: height });
    else {
      if (hole.sill > 0) out.push({ a0, a1, y0: 0, y1: hole.sill });
      if (hole.top < height) out.push({ a0, a1, y0: hole.top, y1: height });
    }
  }
  return out;
}

/** A wall in the house's own frame: the half-lengths and the line it stands on. */
export function wallSpan(h: EmberHouse, side: Side): { length: number; along: 'x' | 'z'; from: number; to: number } {
  const { halfW: w, halfD: d, wallT: t } = h;
  switch (side) {
    case 'front': return { length: 2 * w, along: 'x', from: d - t, to: d };
    case 'back': return { length: 2 * w, along: 'x', from: -d, to: -d + t };
    case 'left': return { length: 2 * (d - t), along: 'z', from: -w, to: -w + t };
    case 'right': return { length: 2 * (d - t), along: 'z', from: w - t, to: w };
  }
}

/** Head room (m) over a stair: the floor above is open where there would be less. */
const HEAD_M = 2;
/** Where the floor above a stair is open: from this x to the stair's top. */
export const stairOpensAt = (h: EmberHouse, s: Stair): number => s.x + s.run * Math.max(0, 1 - HEAD_M / h.storeyM);

/** The box a floor-standing thing fills, in x and z. */
function solidOf(f: Furniture): { x0: number; x1: number; z0: number; z1: number; h: number } | null {
  const size = SOLID[f.kind];
  if (!size) return null;
  const w = f.length ?? size[0];
  const [hx, hz] = (f.turn ?? 0) % 2 ? [size[1] / 2, w / 2] : [w / 2, size[1] / 2];
  return { x0: f.x - hx, x1: f.x + hx, z0: f.z - hz, z1: f.z + hz, h: size[2] };
}

/** Everything a walker meets, each from its own floor up. Windows are walls to them. */
export function houseSolids(h: EmberHouse): (SolidBox & { base: number })[] {
  // The site frame's r is x, and its f points to the back wall.
  const box = (x0: number, x1: number, z0: number, z1: number, base: number, top: number) => ({ r0: x0, r1: x1, f0: -z1, f1: -z0, base, top });
  const out: (SolidBox & { base: number })[] = [];
  for (let level = 0; level < h.floors; level++) {
    const base = level * h.storeyM, top = base + h.storeyM;
    for (const side of ['front', 'back', 'left', 'right'] as const) {
      const s = wallSpan(h, side);
      const doors = h.openings.filter((o) => o.side === side && o.level === level && o.sill === 0);
      for (const p of wallPieces(s.length, h.storeyM, doors)) {
        if (p.y0 > 0) continue;
        out.push(s.along === 'x' ? box(p.a0, p.a1, s.from, s.to, base, top) : box(s.from, s.to, p.a0, p.a1, base, top));
      }
    }
  }
  for (const p of h.partitions) out.push(box(p.x0, p.x1, p.z0, p.z1, 0, h.storeyM));
  for (const s of h.stairs) {
    // The stair's open side, past its first steps: nobody walks in under it, or off it.
    const base = s.level * h.storeyM, z = s.z + s.width / 2;
    out.push(box(s.x + 1.1, s.x + s.run, z, z + 0.08, base, base + h.storeyM));
  }
  for (const f of h.furniture) {
    const s = solidOf(f), base = (f.level ?? 0) * h.storeyM;
    if (s) out.push(box(s.x0, s.x1, s.z0, s.z1, base, base + s.h));
  }
  return out;
}

export interface HouseSite {
  house: EmberHouse;
  frame: StructureFrame;
  /** Elevation of the ground floor (m), and of the lowest ground under the house. */
  floor: number;
  low: number;
  /** Steps out of each door: from (x, z), `dir` out along z, `len` metres down to the ground at `foot`. */
  steps: { x: number; z: number; dir: 1 | -1; half: number; len: number; foot: number }[];
}

let sites: readonly HouseSite[] | null = null;
/** Each house on its ground, its floor level and clear of the highest spot under it. */
export function emberHouseSites(): readonly HouseSite[] {
  return sites ??= EMBER_HOUSES.map((h) => {
    const normal = planNormal(footprint(h.id).at);
    const north = EMBER_ISLE_NORTH;
    const back = h.faces === 'down' ? north : (north.map((v) => -v) as Vec3);
    const frame = structureFrame(normal, yawFacing(normal, back));
    const ground = (x: number, z: number) => groundElevationAt(siteToNormal(frame, x, -z));
    const front = h.halfD + (h.porch?.depth ?? 0);
    let low = Infinity, high = -Infinity;
    for (let i = 0; i <= 12; i++) for (let j = 0; j <= 12; j++) {
      const e = ground(-h.halfW + (h.halfW * i) / 6, -h.halfD + ((front + h.halfD) * j) / 12);
      low = Math.min(low, e); high = Math.max(high, e);
    }
    const floor = high + FLOOR_RISE_M;
    const steps = h.openings.filter((o) => o.sill === 0 && (o.side === 'front' || o.side === 'back')).map((o) => {
      const dir = o.side === 'front' ? 1 as const : -1 as const;
      const z = dir > 0 ? front : -h.halfD;
      // One metre of steps for each 40 cm of height.
      let len = 0.8;
      for (let i = 0; i < 4; i++) len = Math.min(6, Math.max(0.8, (floor - ground(o.at, z + dir * len)) / 0.4));
      return { x: o.at, z, dir, half: o.half + 0.2, len, foot: ground(o.at, z + dir * len) };
    });
    return { house: h, frame, floor, low, steps };
  });
}

/** Room kept between the camera and an inside wall. */
const EYE_GAP = 0.25;

/** The floors, stairs and walls of every house, as ground for the physics and the camera. */
export function emberHouseDecks(): DeckSurface[] {
  return emberHouseSites().flatMap(({ house: h, frame, floor, steps }) => {
    const reach = Math.hypot(h.halfW, h.halfD) + 8;
    const at = (n: Vec3) => {
      const s = normalToSite(frame, n);
      return s && Math.hypot(s.r, s.f) < reach ? { x: s.r, z: -s.f, lift: floor + floorBulge(s.r, s.f) } : null;
    };
    const inside = (x: number, z: number) => Math.abs(x) <= h.halfW && Math.abs(z) <= h.halfD;
    const solids = houseSolids(h);
    const top = h.floors * h.storeyM;
    const decks: DeckSurface[] = [{
      id: `ember-house:${h.id}`,
      elevationAt(n) {
        const p = at(n);
        if (!p) return null;
        if (inside(p.x, p.z)) return p.lift;
        const porch = h.porch;
        if (porch && Math.abs(p.x - porch.x) <= porch.half && p.z > 0 && p.z <= h.halfD + porch.depth) return p.lift;
        for (const s of steps) {
          const out = (p.z - s.z) * s.dir;
          if (Math.abs(p.x - s.x) <= s.half && out >= 0 && out <= s.len) return p.lift + (s.foot - p.lift) * (out / s.len);
        }
        return null;
      },
      confine(n, feet, radius) {
        const s = normalToSite(frame, n);
        if (!s || Math.hypot(s.r, s.f) > reach) return null;
        const above = feet - floor;
        // The ground outside can lie well under the floor; its walls stop you there too.
        const fixed = pushOutOfBoxes(solids.filter((b) => b.base === 0 || above > b.base - 1.5), s.r, s.f, above, radius);
        return fixed ? siteToNormal(frame, fixed.r, fixed.f) : null;
      },
      cameraReach(from, to, feet) {
        const above = feet - floor;
        const [a, b] = [at(from), at(to)];
        const iw = h.halfW - h.wallT, id = h.halfD - h.wallT;
        if (!a || !b || above < -DECK_STEP_UP || above > top || Math.abs(a.x) > iw || Math.abs(a.z) > id) return 1;
        const along = (p: number, q: number, lim: number) => (Math.abs(q) <= lim ? 1 : Math.min(1, Math.max(0, (Math.sign(q) * lim - p) / (q - p))));
        return Math.min(along(a.x, b.x, iw - EYE_GAP), along(a.z, b.z, id - EYE_GAP));
      },
      // Small rooms and low ceilings: seen through your own eyes.
      closeUp(from, back, feet, held) {
        const above = feet - floor;
        if (above > top) return false;
        const p = at(from);
        if (!p) return false;
        if (above >= -DECK_STEP_UP && inside(p.x, p.z)) return true;
        const b = held ? at(back) : null;
        return !!b && Math.abs(b.x) < h.halfW + EYE_GAP && Math.abs(b.z) < h.halfD + EYE_GAP;
      },
    }];
    for (let level = 1; level < h.floors; level++) {
      const under = h.stairs.filter((s) => s.level === level - 1);
      decks.push({
        id: `ember-house:${h.id}:floor-${level}`,
        elevationAt(n) {
          const p = at(n);
          if (!p || !inside(p.x, p.z)) return null;
          if (under.some((s) => Math.abs(p.z - s.z) <= s.width / 2 && p.x > stairOpensAt(h, s) && p.x < s.x + s.run)) return null;
          return p.lift + level * h.storeyM;
        },
      });
    }
    h.stairs.forEach((s) => decks.push({
      id: `ember-house:${h.id}:stairs-${s.level}`,
      elevationAt(n) {
        const p = at(n);
        if (!p || Math.abs(p.z - s.z) > s.width / 2 || p.x < s.x || p.x > s.x + s.run) return null;
        return p.lift + (s.level + (p.x - s.x) / s.run) * h.storeyM;
      },
    }));
    return decks;
  });
}
