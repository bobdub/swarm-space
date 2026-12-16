/**
 * biomeLayout — where the deterministic starter biome puts everything,
 * without placing it (`natureSeed.ts` places it). Pure, so other layouts
 * (villager home plots, where villagers work stone and fiber) can use the
 * trees, boulders, grass and pond.
 */
import { hiveSpotOnTree } from '@/lib/brain/nature/hiveRehome';
import type { Spot } from '@/lib/brain/nature/natureGrowth';
import type { NatureKind } from './natureCatalog';
import { POND_CENTRE, POND_RADIUS } from './pond';

/** Worker bees that forage from the hive. */
export const WORKER_BEES = 8;

/** How many gatherable boulders the starter biome scatters. */
export const STONE_COUNT = 8;

const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

function hash32(s: string): number {
  let h = 5381 >>> 0;
  for (let i = 0; i < s.length; i++) h = (((h << 5) + h) ^ s.charCodeAt(i)) >>> 0;
  return h >>> 0;
}

/** Deterministic [0,1) PRNG seeded by string. */
function rng(seed: string): () => number {
  let s = hash32(seed) || 1;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

export interface PlaceArgs {
  anchorPeerId: string;
  kind: NatureKind;
  id: string;
  rightOffset: number;
  forwardOffset: number;
  meta?: Record<string, unknown>;
}

/**
 * The biome's 10 trees, in a wide ring round the village. A pure
 * function, so other layouts (villager homes) can keep clear of them.
 */
export function biomeTreeSpots(): { id: string; x: number; z: number }[] {
  const out: { id: string; x: number; z: number }[] = [];
  for (let i = 0; i < 10; i++) {
    const a = i * GOLDEN_ANGLE + 0.5;
    const rr = 14 + (i % 3) * 4;
    out.push({ id: `tree-${i}`, x: Math.cos(a) * rr, z: Math.sin(a) * rr });
  }
  return out;
}

/** Every piece the starter biome places, and where, without placing it. */
export interface BiomeLayout {
  places: PlaceArgs[];
  ids: string[];
  trees: { id: string; x: number; z: number }[];
  flowerSpots: Spot[];
  stoneSpots: Spot[];
  /** Grass blades (where villagers cut fiber). */
  grassSpots: Spot[];
  /** Where the hive hangs. */
  hive: Spot;
  hostId: string;
  pond: { x: number; z: number; r: number };
}

/**
 * Where the default biome puts everything, for `anchorPeerId`. Pure: the
 * same anchor always gives the same layout.
 */
export function defaultBiomeLayout(anchorPeerId: string): BiomeLayout {
  const places: PlaceArgs[] = [];
  const place = (args: PlaceArgs) => { places.push(args); };
  const r = rng(`biome:${anchorPeerId}`);
  const ids: string[] = [];

  // Pond centre — 30 m forward, 0 m right (opposite side of the apartment).
  const PCX = POND_CENTRE.right;     // right offset of pond centre
  const PCZ = POND_CENTRE.forward;   // forward offset (negative = behind apartment)

  // ── Pond: 12 water tiles in a soft disc around (PCX, PCZ) ──
  const POND_R = POND_RADIUS;
  for (let i = 0; i < 12; i++) {
    const a = i * GOLDEN_ANGLE;
    const rr = Math.sqrt((i + 0.5) / 12) * POND_R;
    const id = `water-${i}`;
    place({
      anchorPeerId,
      kind: 'water',
      id,
      rightOffset: PCX + Math.cos(a) * rr,
      forwardOffset: PCZ + Math.sin(a) * rr,
    });
    ids.push(id);
  }

  // ── Grass: 30 blades scattered in a 25 m disc around the village ──
  const grassSpots: Spot[] = [];
  for (let i = 0; i < 30; i++) {
    const a = r() * Math.PI * 2;
    const rr = 6 + r() * 19;
    const id = `grass-${i}`;
    grassSpots.push({ x: Math.cos(a) * rr, z: Math.sin(a) * rr });
    place({
      anchorPeerId,
      kind: 'grass',
      id,
      rightOffset: Math.cos(a) * rr,
      forwardOffset: Math.sin(a) * rr,
    });
    ids.push(id);
  }

  // ── Flowers: 18 around the meadow, kept off the pond ──
  const flowerSpots: Spot[] = [];
  let placedFlowers = 0;
  for (let i = 0; placedFlowers < 18 && i < 200; i++) {
    const a = r() * Math.PI * 2;
    const rr = 8 + r() * 16;
    const x = Math.cos(a) * rr;
    const z = Math.sin(a) * rr;
    if (Math.hypot(x - PCX, z - PCZ) < POND_R + 1) continue;
    const id = `flower-${placedFlowers}`;
    place({
      anchorPeerId,
      kind: 'flower',
      id,
      rightOffset: x,
      forwardOffset: z,
      meta: { compound: ['carotenoid', 'anthocyanin', 'chlorophyll'][placedFlowers % 3] },
    });
    ids.push(id);
    flowerSpots.push({ x, z });
    placedFlowers++;
  }

  const trees: { id: string; x: number; z: number }[] = [];
  // ── Trees: 10 in a wide ring (the tile-pinned `tree-01` legacy id is
  // also already placed by SurfaceTree; we skip that one to avoid id collision). ──
  for (const t of biomeTreeSpots()) {
    const id = t.id;  // tree-01 may collide with SurfaceTree; engine is idempotent so the duplicate is a no-op.
    place({
      anchorPeerId,
      kind: 'tree',
      id,
      rightOffset: t.x,
      forwardOffset: t.z,
      meta: { stage: 'mature' },
    });
    trees.push(t);
    ids.push(id);
  }

  // ── Fish: 10 inside the pond (7 female, 3 male) ──
  for (let i = 0; i < 10; i++) {
    const a = r() * Math.PI * 2;
    const rr = r() * (POND_R - 0.6);
    const id = `fish-${i}`;
    place({
      anchorPeerId,
      kind: 'fish',
      id,
      rightOffset: PCX + Math.cos(a) * rr,
      forwardOffset: PCZ + Math.sin(a) * rr,
      meta: { sex: i < 7 ? 'female' : 'male' },
    });
    ids.push(id);
  }

  // ── Hive + bees: wild hives hang from a branch, not sit on the grass.
  // Pick the tree closest to the hive's old meadow spot and hang the hive
  // HIVE_REACH metres out along a branch, on the side facing the village so
  // it is in view. The renderer draws the branch back to the trunk. ──
  const OLD_HX = 8, OLD_HZ = 22;
  const host = trees.reduce((best, t) =>
    Math.hypot(t.x - OLD_HX, t.z - OLD_HZ) < Math.hypot(best.x - OLD_HX, best.z - OLD_HZ) ? t : best);
  const spot = hiveSpotOnTree(host);
  const HX = spot.x;
  const HZ = spot.z;
  place({
    anchorPeerId,
    kind: 'hive',
    id: 'hive-0',
    rightOffset: HX,
    forwardOffset: HZ,
    meta: {
      honey: 0,
      workerCap: WORKER_BEES,
      treeId: `tree:${host.id}`,
      // Trunk position relative to the hive, in the hive's right/forward frame.
      trunkRight: spot.trunkRight,
      trunkForward: spot.trunkForward,
    },
  });
  ids.push('hive-0');

  place({
    anchorPeerId,
    kind: 'queen_bee',
    id: 'queen-0',
    rightOffset: HX,
    forwardOffset: HZ,
    meta: { hiveId: 'hive-0' },
  });
  ids.push('queen-0');

  for (let i = 0; i < WORKER_BEES; i++) {
    const a = (i / WORKER_BEES) * Math.PI * 2;
    const id = `bee-${i}`;
    place({
      anchorPeerId,
      kind: 'bee',
      id,
      rightOffset: HX + Math.cos(a) * 1.4,
      forwardOffset: HZ + Math.sin(a) * 1.4,
      meta: { hiveId: 'hive-0', state: 'foraging', worker: i },
    });
    ids.push(id);
  }

  // ── Stone: granite boulders scattered round the meadow. Each carries a
  // size + shape seed so the renderer can build a unique procedural rock
  // (no imported model). Placed last so earlier species keep their layout.
  const stoneSpots: Spot[] = [];
  let placedStones = 0;
  for (let i = 0; placedStones < STONE_COUNT && i < 200; i++) {
    const a = r() * Math.PI * 2;
    const rr = 10 + r() * 16;
    const x = Math.cos(a) * rr;
    const z = Math.sin(a) * rr;
    const size = 0.55 + r() * 0.5;
    const shapeSeed = Math.floor(r() * 0x7fffffff);
    if (Math.hypot(x - PCX, z - PCZ) < POND_R + 2) continue;
    if (Math.hypot(x - HX, z - HZ) < 4) continue;
    const id = `stone-${placedStones}`;
    place({
      anchorPeerId,
      kind: 'stone',
      id,
      rightOffset: x,
      forwardOffset: z,
      meta: { size, shapeSeed },
    });
    ids.push(id);
    stoneSpots.push({ x, z });
    placedStones++;
  }

  return { places, ids, trees, flowerSpots, stoneSpots, grassSpots, hive: { x: HX, z: HZ }, hostId: host.id, pond: { x: PCX, z: PCZ, r: POND_R } };
}
