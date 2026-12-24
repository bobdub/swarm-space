/**
 * realEstateAppraisal — reads the world for `realEstatePricing`: what is owned
 * and built round a block, how far the places are, and how much is dug out.
 *
 * Runs only when somebody asks for a price. Everything it reads is shared
 * (claims, buildings, holes), so two devices that hold the same world give the
 * same price.
 */
import { USER_HOUSE_ID, BLANK_BAR_ID, JETTY_ID, TRADING_STAND_ID, getPrefab, isCarriedPrefab } from '@/lib/brain/prefabHouseCatalog';
import type { Vec3 } from '@/lib/brain/earth';
import { DIG_STEP_M, getCarvedDepth } from '@/lib/world/carvedCellsStore';
import { landClaimsVersion, listLandClaims } from '@/lib/world/landClaimsStore';
import {
  blocksAcrossJoin, blocksOnWorld, chordMetres, groundMetres, landFaces, landWorldOfBlock, normalToTangent, tangentDirection,
  type LandWorldId,
} from '@/lib/world/landGrid';
import { BOX_PRICE_SWARM, PLOT_CELL, tangentToCell } from '@/lib/world/landPlots';
import { placementLocalDir } from '@/lib/world/placementController';
import { NEIGHBOURHOOD_M, quoteBlock, sumQuotes, type BlockFacts, type LandQuote } from '@/lib/world/realEstatePricing';
import { standingStructures } from '@/lib/world/standingStructures';
import { arcMetres, footprintCells, villageLandmark } from '@/lib/world/structureRules';
import { buildingShape, isStructure } from '@/lib/world/structureShape';
import { listPlacements } from '@/lib/world/worldPlacementsStore';

export interface Block { cx: number; cz: number }

const keyOf = (cx: number, cz: number) => `${cx}:${cz}`;
/** A jetty stands over the water, so it counts for the blocks this close to it (m). */
const JETTY_LANDING_M = 12;

/** Direction of the middle of a block, in the frame of its world. */
export function blockDirection({ cx, cz }: Block): Vec3 {
  return tangentDirection((cx + 0.5) * PLOT_CELL, (cz + 0.5) * PLOT_CELL);
}

/** Metres over the ground between two blocks; Infinity when they are on different worlds. */
export function metresBetween(a: Block, b: Block): number {
  const world = landWorldOfBlock(a.cx);
  return world === landWorldOfBlock(b.cx) ? groundMetres(blockDirection(a), blockDirection(b), world) : Infinity;
}

const nearest = (n: Vec3, places: readonly Vec3[], world: LandWorldId) =>
  places.reduce((best, p) => Math.min(best, arcMetres(n, p, world)), Infinity);

/** What stands where on a world, read once for all the blocks of a quote. */
function readBuildings(world: LandWorldId) {
  const structures = standingStructures().filter((s) => (s.world ?? 'earth') === world);
  const on = new Map<string, NonNullable<BlockFacts['buildings']>>();
  const add = (k: string, kind: 'house' | 'bar' | 'piece') => {
    const at = on.get(k) ?? {};
    at[kind] = (at[kind] ?? 0) + 1;
    on.set(k, at);
  };
  for (const s of structures) {
    const shape = buildingShape(s.prefabId);
    if (!shape) continue;
    const kind = s.prefabId === USER_HOUSE_ID ? 'house' : 'bar';
    for (const c of footprintCells(s.localNormal, s.yaw, shape, s.world)) add(keyOf(c.cx, c.cz), kind);
  }
  for (const r of listPlacements()) {
    // Tools lying about aren't buildings, and a Trading Stand stays its keeper's.
    const prefab = getPrefab(r.prefabId);
    if (!prefab || isStructure(r.prefabId) || r.prefabId === TRADING_STAND_ID || isCarriedPrefab(prefab)) continue;
    const t = normalToTangent(placementLocalDir(r), r.world);
    const c = tangentToCell(t.tx, t.tz);
    add(keyOf(c.cx, c.cz), 'piece');
  }
  const dirs = (prefabId: string) => structures.filter((s) => s.prefabId === prefabId).map((s) => s.localNormal);
  const withVillage = (prefabId: string) => {
    const village = world === 'earth' ? villageLandmark(prefabId) : null;
    return village ? [village, ...dirs(prefabId)] : dirs(prefabId);
  };
  return { on, structures, bars: withVillage(BLANK_BAR_ID), jetties: withVillage(JETTY_ID), placedJetties: dirs(JETTY_ID) };
}

/** The blocks round a block, those over a join between two land faces included. */
function blocksBeside({ cx, cz }: Block): Block[] {
  const out = new Map<string, Block>();
  for (let dx = -1; dx <= 1; dx++) {
    for (let dz = -1; dz <= 1; dz++) if (dx || dz) out.set(keyOf(cx + dx, cz + dz), { cx: cx + dx, cz: cz + dz });
  }
  for (const [ox, oz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    for (const b of blocksAcrossJoin(cx, cz, ox, oz)) out.set(keyOf(b.cx, b.cz), b);
  }
  return [...out.values()];
}

const holeSteps = (cx: number, cz: number) => getCarvedDepth(`block:${cx}:${cz}`) / DIG_STEP_M;

/** What these blocks are worth together. The neighbourhood is the one round their middle block. */
export function appraiseLand(blocks: readonly Block[]): LandQuote {
  const world = landWorldOfBlock(blocks[0].cx);
  const claims = listLandClaims().filter((c) => landWorldOfBlock(c.cx) === world);
  const village = landFaces()[0].normal;

  const mean = blocks.reduce((s, b) => ({ cx: s.cx + b.cx / blocks.length, cz: s.cz + b.cz / blocks.length }), { cx: 0, cz: 0 });
  const off = (b: Block) => Math.hypot(b.cx - mean.cx, b.cz - mean.cz);
  const centre = blocks.reduce((best, b) => (off(b) < off(best) ? b : best), blocks[0]);
  const at = blockDirection(centre);
  const close = (n: Vec3) => chordMetres(at, n, world) <= NEIGHBOURHOOD_M;
  const nearbyClaims = claims.filter((c) => close(blockDirection(c))).length;
  const { on, structures, bars, jetties, placedJetties } = readBuildings(world);
  const nearbyStructures = structures.filter((s) => close(s.localNormal)).length;

  if (world !== 'earth') {
    // No village, water or digging out here: how much land is taken, and what is built, count.
    return sumQuotes(blocks.map((b) => quoteBlock({
      basePrice: BOX_PRICE_SWARM, ownedBlocks: claims.length, worldBlocks: blocksOnWorld(world),
      barM: nearest(blockDirection(b), bars, world), jettyM: Infinity, villageM: Infinity,
      nearbyClaims, nearbyStructures, buildings: { ...on.get(keyOf(b.cx, b.cz)) }, holeSteps: 0, nearbyHoleSteps: 0,
    })));
  }

  return sumQuotes(blocks.map((b) => {
    const n = blockDirection(b);
    const jetty = placedJetties.filter((j) => arcMetres(n, j) <= JETTY_LANDING_M).length;
    return quoteBlock({
      basePrice: BOX_PRICE_SWARM,
      ownedBlocks: claims.length,
      barM: nearest(n, bars, world),
      jettyM: nearest(n, jetties, world),
      villageM: arcMetres(n, village),
      nearbyClaims,
      nearbyStructures,
      buildings: { ...on.get(keyOf(b.cx, b.cz)), ...(jetty ? { jetty } : null) },
      holeSteps: holeSteps(b.cx, b.cz),
      nearbyHoleSteps: blocksBeside(b).reduce((sum, o) => sum + holeSteps(o.cx, o.cz), 0),
    });
  }));
}

export function appraiseBlock(cx: number, cz: number): LandQuote {
  return appraiseLand([{ cx, cz }]);
}

/** The Boundary Marker points at one block for many frames; its price is worked out this often at most. */
const GLANCE_MS = 2000;
let glance: { key: string; at: number; quote: LandQuote } | null = null;

/** `appraiseBlock` for the block the marker is on, good for a moment. */
export function glanceAtBlock(cx: number, cz: number, now = Date.now()): LandQuote {
  const key = `${cx}:${cz}:${landClaimsVersion()}`;
  if (glance?.key !== key || now - glance.at > GLANCE_MS) glance = { key, at: now, quote: appraiseBlock(cx, cz) };
  return glance.quote;
}
