/**
 * villageHomeBlocks — keeps one builder block per villager home in step
 * with the shared clock (`villageHomes.ts`).
 *
 * Homes go through `BuilderBlockEngine` like every other world object, so
 * the renderer only reads blocks. A home appears once building starts,
 * its `meta.progress` (rounded, so a block isn't re-stamped every beat)
 * drives the three stages in the renderer, `meta.occupied` lights the
 * hearth while its owner sleeps inside, `meta.garden*` say how its garden
 * stands (`villageGarden.ts`), and it is taken down when the
 * villager dies or leaves the roster. Once the walls start to rise a ring
 * of solid posts stands round the home (`villageHomeShape.ts`), doorway
 * left open, so players are stopped by the wall and can walk in at the
 * door.
 */
import { getBuilderBlockEngine } from '@/lib/brain/builderBlockEngine';
import type { Npc } from './npcTypes';
import { homeProgress, hutPlacement } from './villageHomes';
import { gardenSide } from './villageHomeSlots';
import { gardenAt, harvestAt } from './villageGarden';
import { BAY_SPACING_M, WORKSHOP_LABEL, craftStations, workshopSite } from './villageCraftYard';
import { VILLAGE_STAND_SITE, VILLAGE_STAND_SOLIDS, VILLAGE_STAND_SOLID_R } from './villageStandSite';
import { WALL_COLLIDER_R, wallColliderOffsets } from './villageHomeShape';

export const HOME_BLOCK_KIND = 'npc-home';
/** One post of a home's wall ring: nothing drawn, only solid (`uqrcPhysics.solidRadiusFor`). */
export const HOME_WALL_KIND = 'npc-home-wall';
/** The village's shared workshop (`villageCraftYard.ts`). */
export const STATION_BLOCK_KIND = 'npc-station';
/** Solid parts of the workshop: its bench and roof posts. */
export const STATION_SOLID_KIND = 'npc-station-solid';
/** The village's Trading Stand (`villageStandSite.ts`), and the solid posts in it. */
export const VILLAGE_STAND_KIND = 'npc-stand';
const STAND_SOLID_KIND = 'npc-stand-solid';
export const VILLAGE_STAND_BODY = `${VILLAGE_STAND_KIND}:village`;
/** Block id of the workshop. */
export const WORKSHOP_BLOCK_ID = 'workshop';
/** Walls are solid once they start to rise (the second building evening). */
const WALLS_FROM_PROGRESS = 1 / 3;
/** Half-size of the workshop's roof (m): along the bench, and front to back. */
export const WORKSHOP_HALF_LEN_M = 3.6;
export const WORKSHOP_HALF_DEPTH_M = 1.6;
let _yardAnchor: string | null = null;

/** Progress steps the block is stamped at (1 % each). */
const PROGRESS_STEPS = 100;
/** Steps the garden's growth and picking are stamped at. */
const GARDEN_STEPS = 40;

/** The garden as the renderer reads it: absent until the home is finished. */
function gardenMeta(npc: Npc, seconds: number): Record<string, unknown> {
  const g = gardenAt(npc, seconds);
  if (!g) return {};
  const step = (v: number) => Math.round(v * GARDEN_STEPS) / GARDEN_STEPS;
  const crate = harvestAt(npc, seconds);
  return {
    // On the side away from the garden gate; drawn x runs against the plane's (`drawnTurn`).
    crateSide: gardenSide(npc.name),
    crateCrop: crate?.crop ?? g.crop,
    crateLeft: step(crate?.left ?? 0),
    gardenGrowth: step(g.growth),
    gardenPicked: step(g.picked),
    gardenCrop: g.crop,
  };
}

/** npc id → anchor of a home block this module placed. */
const _placed = new Map<string, string>();
/** npc id → number of wall colliders standing round its home. */
const _walls = new Map<string, number>();
/** Ids of the workshop's solid parts currently placed. */
let _yardSolids: string[] = [];

const wallBlockId = (npcId: string, i: number) => `${npcId}:home:w${i}`;

function removeWalls(npcId: string): void {
  const n = _walls.get(npcId);
  if (!n) return;
  const engine = getBuilderBlockEngine();
  for (let i = 0; i < n; i++) engine.removeBlock(`${HOME_WALL_KIND}:${wallBlockId(npcId, i)}`);
  _walls.delete(npcId);
}

/** Stand the wall ring round a home, doorway left open, so nobody walks through it. */
function placeWalls(npc: Npc): void {
  if (_walls.has(npc.id)) return;
  const engine = getBuilderBlockEngine();
  const spot = hutPlacement(npc.name);
  const offsets = wallColliderOffsets(spot.yaw);
  offsets.forEach((o, i) => {
    engine.placeBlock({
      id: wallBlockId(npc.id, i),
      kind: HOME_WALL_KIND,
      anchorPeerId: npc.anchorPeerId,
      rightOffset: spot.tx + o.dx,
      forwardOffset: spot.tz + o.dz,
      upOffset: 0,
      mass: 20,
      basin: 0, // collision only; the home block owns the field basin
      meta: { npcId: npc.id, solidRadius: WALL_COLLIDER_R },
    });
  });
  _walls.set(npc.id, offsets.length);
}

/** Body id the renderer subscribes to for `npcId`'s home. */
export function homeBodyId(npcId: string): string {
  return `${HOME_BLOCK_KIND}:${homeBlockId(npcId)}`;
}

/** Bare block id of `npcId`'s home (distinct from its body slot ids). */
function homeBlockId(npcId: string): string {
  return `${npcId}:home`;
}

/** Place, update or remove every villager's home block for epoch `seconds`. */
export function syncVillageHomes(roster: readonly Npc[], seconds: number): void {
  const engine = getBuilderBlockEngine();
  const alive = new Set<string>();
  for (const npc of roster) {
    const progress = Math.round(homeProgress(npc.name, seconds) * PROGRESS_STEPS) / PROGRESS_STEPS;
    if (progress <= 0) continue;
    alive.add(npc.id);
    const stamp: Record<string, unknown> = { progress, occupied: npc.indoors === true, ...gardenMeta(npc, seconds) };
    const prevAnchor = _placed.get(npc.id);
    const current = engine.getBlock(homeBodyId(npc.id));
    if (current && prevAnchor === npc.anchorPeerId) {
      if (progress > WALLS_FROM_PROGRESS) placeWalls(npc);
      if (Object.keys(stamp).every((k) => current.meta[k] === stamp[k])) continue;
      engine.upgradeBlock(homeBodyId(npc.id), { meta: { ...current.meta, ...stamp } });
      continue;
    }
    if (current) engine.removeBlock(homeBodyId(npc.id));
    removeWalls(npc.id);
    const spot = hutPlacement(npc.name);
    engine.placeBlock({
      id: homeBlockId(npc.id),
      kind: HOME_BLOCK_KIND,
      anchorPeerId: npc.anchorPeerId,
      rightOffset: spot.tx,
      forwardOffset: spot.tz,
      upOffset: 0,
      yaw: spot.yaw,
      mass: 40,
      basin: 0.3,
      meta: { npcId: npc.id, npcName: npc.name, ...stamp },
    });
    _placed.set(npc.id, npc.anchorPeerId);
    if (progress > WALLS_FROM_PROGRESS) placeWalls(npc);
  }
  for (const npcId of [..._placed.keys()]) {
    if (alive.has(npcId)) continue;
    engine.removeBlock(homeBodyId(npcId));
    removeWalls(npcId);
    _placed.delete(npcId);
  }
}

/**
 * Keep the village's one workshop standing on `anchorPeerId`. Called on
 * every village heartbeat while a villager is alive: if the workshop is
 * missing (never built, taken down, or the anchor moved) it is put back,
 * bench, roof posts and all.
 */
export function syncCraftYard(anchorPeerId: string): void {
  const engine = getBuilderBlockEngine();
  const bodyId = `${STATION_BLOCK_KIND}:${WORKSHOP_BLOCK_ID}`;
  if (_yardAnchor === anchorPeerId && engine.getBlock(bodyId)) return;
  if (engine.getBlock(bodyId)) engine.removeBlock(bodyId);
  for (const id of _yardSolids) engine.removeBlock(`${STATION_SOLID_KIND}:${id}`);
  _yardSolids = [];

  const w = workshopSite();
  engine.placeBlock({
    id: WORKSHOP_BLOCK_ID,
    kind: STATION_BLOCK_KIND,
    anchorPeerId,
    rightOffset: w.tx,
    forwardOffset: w.tz,
    upOffset: 0,
    yaw: w.yaw,
    mass: 60,
    basin: 0.3,
    meta: { label: WORKSHOP_LABEL, bays: craftStations().map((s) => ({ id: s.id, label: s.label })) },
  });
  // Solid parts, in the bench's own frame: x along the bench, z towards the village centre.
  const solids: Array<{ id: string; x: number; z: number; r: number }> = [];
  const benchHalf = (craftStations().length * BAY_SPACING_M) / 2;
  const n = Math.ceil((benchHalf * 2) / 0.9);
  for (let i = 0; i <= n; i++) solids.push({ id: `bench${i}`, x: -benchHalf + (i / n) * benchHalf * 2, z: 0, r: 0.35 });
  for (const [i, [sx, sz]] of [[-1, -1], [1, -1], [-1, 1], [1, 1]].entries()) {
    solids.push({ id: `post${i}`, x: sx * (WORKSHOP_HALF_LEN_M - 0.2), z: sz * (WORKSHOP_HALF_DEPTH_M - 0.2), r: 0.15 });
  }
  for (const s of solids) {
    engine.placeBlock({
      id: s.id,
      kind: STATION_SOLID_KIND,
      anchorPeerId,
      // Local +x runs along (−uz, ux); local +z points back to the centre (−u).
      rightOffset: w.tx - w.uz * s.x - w.ux * s.z,
      forwardOffset: w.tz + w.ux * s.x - w.uz * s.z,
      upOffset: 0,
      mass: 20,
      basin: 0,
      meta: { solidRadius: s.r },
    });
    _yardSolids.push(s.id);
  }
  _yardAnchor = anchorPeerId;
}

/** Keep the village's Trading Stand standing, like the workshop. */
export function syncVillageStand(anchorPeerId: string): void {
  const engine = getBuilderBlockEngine();
  const current = engine.getBlock(VILLAGE_STAND_BODY);
  if (current?.anchorPeerId === anchorPeerId) return;
  if (current) engine.removeBlock(VILLAGE_STAND_BODY);
  engine.placeBlock({
    id: 'village', kind: VILLAGE_STAND_KIND, anchorPeerId,
    rightOffset: VILLAGE_STAND_SITE.tx, forwardOffset: VILLAGE_STAND_SITE.tz, upOffset: 0, yaw: VILLAGE_STAND_SITE.yaw,
    mass: 40, basin: 0.3, meta: { solidRadius: 0 },
  });
  VILLAGE_STAND_SOLIDS.forEach((s, i) => {
    engine.removeBlock(`${STAND_SOLID_KIND}:${i}`);
    engine.placeBlock({
      id: String(i), kind: STAND_SOLID_KIND, anchorPeerId,
      rightOffset: s.tx, forwardOffset: s.tz, upOffset: 0,
      mass: 20, basin: 0, meta: { solidRadius: VILLAGE_STAND_SOLID_R },
    });
  });
}

/** Ids of the homes currently placed (renderer + tests). */
export function placedHomeIds(): string[] {
  return [..._placed.keys()];
}

/** Test seam. */
export function _resetVillageHomesForTest(): void {
  _placed.clear();
  _walls.clear();
  _yardSolids = [];
  _yardAnchor = null;
}
