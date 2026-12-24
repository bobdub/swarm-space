/**
 * structureRules — may this building stand here? One pure answer used by
 * the ghost, the hold-to-build prompt and every later move.
 *
 * - User House: the whole 6 × 6 m footprint on your own private land, and
 *   that land is part of a holding of at least 12 connected blocks.
 * - Blank Bar: the whole 24 × 20 m footprint (80 blocks) on your own land,
 *   and 800 m or more from any other bar, the village's included.
 * - Every other built piece (foundation, floor, wall, door, window, roof,
 *   Trading Stand, Lab builds): wholly on your own private land. A Fire Pit
 *   may also stand on free ground, for a while (`firePitLife.ts`).
 *   Carried tools and consumables may be put down anywhere.
 * - Jetty & Boat: a shoreline with a fair mix of land and water and a berth
 *   deep enough (`findJettySite`), 800 m or more from any other jetty, and
 *   never across another player's land.
 *
 * Two players who were apart may each build a bar inside 800 m of the
 * other. Every peer then keeps the older one (`standingStructures`): the
 * younger is not raised anywhere, and only its owner sees where it was.
 */
import { getEarthLocalSiteFrame, type Vec3 } from '@/lib/brain/earth';
import { BAR_FORWARD_M, BAR_RIGHT_M } from '@/lib/brain/barSite';
import { BLANK_BAR_ID, FIRE_PIT_ID, JETTY_ID, getPrefab, isCarriedPrefab, type Prefab } from '@/lib/brain/prefabHouseCatalog';
import { findJettySite, getVillageDockSite, travel, type JettySiteResult } from '@/lib/brain/sea/dockSite';
import { WORKSHOP_CLEAR_M, workshopSite } from '@/lib/brain/npc/villageCraftYard';
import { HUT_R, HUT_ROOF_R } from '@/lib/brain/npc/villageHomeShape';
import { homeHutSpots } from '@/lib/brain/npc/villageHomeSlots';
import { worldRadius, type LandWorldId } from '@/lib/brain/worldGround';
import { isUnderRaven } from '@/lib/raven/ship/berth';
import { WORLD_GRID_ORIGIN_ANCHOR } from '@/lib/world/buildGrid';
import { joinLinks, normalToTangent } from '@/lib/world/landGrid';
import { getPlotAtTangent, loadLandPlots, plotKind, tangentToCell, type LandPlot } from '@/lib/world/landPlots';
import { buildingShape, isStructure, type BuildingShape } from '@/lib/world/structureShape';
import {
  fitToGround, normalToSite, pieceFrame, siteToNormal, structureFrame, yawFacing,
} from '@/lib/world/structureFrame';

/** Connected owned blocks a house needs. */
export const HOUSE_MIN_BLOCKS = 12;
/** Connected owned blocks a bar needs: its own 10 × 8 block footprint. */
export const BAR_MIN_BLOCKS = 80;
/** Bars keep this far apart, and so do jetties (metres over the ground). */
export const LANDMARK_SPACING_M = 800;

/** What the rules need to know of a placed structure. */
export interface PlacedStructure {
  placementId: string;
  prefabId: string;
  localNormal?: Vec3;
  yaw: number;
  createdAt: number;
  /** The world it stands on, when that is not the Earth; `localNormal` is then in that world's frame. */
  world?: LandWorldId;
}

export interface StructureCheck {
  prefabId: string;
  /** Unit direction of the middle of the building, in the frame of its world (Earth-local on the Earth). */
  dir: Vec3;
  /** The Earth when left out. */
  world?: LandWorldId;
  yaw: number;
  actorId: string;
  /** Everything already placed. */
  others: readonly PlacedStructure[];
  /** The placement being moved, which never blocks itself. */
  ignoreId?: string;
  plots?: readonly LandPlot[];
}

export type StructureVerdict = { ok: true } | { ok: false; reason: string };

const no = (reason: string): StructureVerdict => ({ ok: false, reason });

/** Metres over the ground between two directions of one world. */
export function arcMetres(a: Vec3, b: Vec3, world: LandWorldId = 'earth'): number {
  const d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  return Math.acos(Math.max(-1, Math.min(1, d))) * worldRadius(world);
}

let villageBar: Vec3 | null = null;
/** The village's own bar or jetty, which count for the spacing. */
export function villageLandmark(prefabId: string): Vec3 | null {
  if (prefabId === JETTY_ID) return getVillageDockSite()?.jettyStart ?? null;
  if (prefabId !== BLANK_BAR_ID) return null;
  if (!villageBar) {
    villageBar = siteToNormal(getEarthLocalSiteFrame(WORLD_GRID_ORIGIN_ANCHOR), BAR_RIGHT_M, BAR_FORWARD_M);
  }
  return villageBar;
}

function isSpaced(prefabId: string): boolean {
  return prefabId === BLANK_BAR_ID || prefabId === JETTY_ID;
}

/** Land blocks a building's walls stand on, on the land grid. */
export function footprintCells(dir: Vec3, yaw: number, s: BuildingShape, world: LandWorldId = 'earth'): { cx: number; cz: number }[] {
  const frame = structureFrame(dir, yaw, world);
  const seen = new Map<string, { cx: number; cz: number }>();
  // Just inside the walls, so a wall on a block's edge doesn't need the next block.
  const w = s.halfW - 0.1, d = s.halfD - 0.1;
  const nr = Math.ceil(w * 2), nf = Math.ceil(d * 2);
  for (let i = 0; i <= nr; i++) {
    for (let j = 0; j <= nf; j++) {
      const t = normalToTangent(siteToNormal(frame, -w + (2 * w * i) / nr, -d + (2 * d * j) / nf), world);
      const c = tangentToCell(t.tx, t.tz);
      seen.set(`${c.cx}:${c.cz}`, c);
    }
  }
  return [...seen.values()];
}

/** How many of the actor's private blocks touch edge to edge from `start`. */
export function connectedOwnedBlocks(plots: readonly LandPlot[], ownerId: string, start: { cx: number; cz: number }): number {
  const own = ownedCells(plots, ownerId);
  const first = `${start.cx}:${start.cz}`;
  if (!own.has(first)) return 0;
  const links = joinLinks(own.values());
  const seen = new Set([first]);
  const queue = [first];
  for (let i = 0; i < queue.length; i++) {
    const { cx, cz } = own.get(queue[i])!;
    const next = [`${cx + 1}:${cz}`, `${cx - 1}:${cz}`, `${cx}:${cz + 1}`, `${cx}:${cz - 1}`];
    for (const k of next.concat(links.get(queue[i]) ?? [])) {
      if (own.has(k) && !seen.has(k)) { seen.add(k); queue.push(k); }
    }
  }
  return seen.size;
}

/** The actor's private blocks. The first plot over a block owns it, as in `getPlotAtCell`. */
function ownedCells(plots: readonly LandPlot[], ownerId: string): Map<string, { cx: number; cz: number }> {
  const taken = new Set<string>();
  const own = new Map<string, { cx: number; cz: number }>();
  for (const p of plots) {
    const mine = p.ownerId === ownerId && plotKind(p) === 'private';
    for (let cz = p.cellRect.cz0; cz < p.cellRect.cz1; cz++) {
      for (let cx = p.cellRect.cx0; cx < p.cellRect.cx1; cx++) {
        const k = `${cx}:${cz}`;
        if (taken.has(k)) continue;
        taken.add(k);
        if (mine) own.set(k, { cx, cz });
      }
    }
  }
  return own;
}

function checkLand(q: StructureCheck, s: BuildingShape, label: string, minBlocks: number): StructureVerdict {
  const plots = q.plots ?? loadLandPlots();
  const own = ownedCells(plots, q.actorId);
  const cells = footprintCells(q.dir, q.yaw, s, q.world);
  const off = cells.filter((c) => !own.has(`${c.cx}:${c.cz}`)).length;
  if (off > 0) {
    return no(`The whole ${label} must stand on your own land. ${off} of its ${cells.length} blocks ${off === 1 ? 'is' : 'are'} not yours yet; claim ${off === 1 ? 'it' : 'them'} with the Boundary Marker.`);
  }
  const have = connectedOwnedBlocks(plots, q.actorId, cells[0]);
  if (have < minBlocks) {
    return no(`A ${label} needs ${minBlocks} connected blocks of your land. This holding has ${have}.`);
  }
  return { ok: true };
}

/** A thin edge (m) may lie over the border, so a wall can stand on the line. */
export const PIECE_EDGE_SLACK_M = 0.2;

/** Spacing (m) of the points checked under a piece: a turned block's corner is not missed between them. */
const PIECE_SAMPLE_M = 0.1;

/** Is this a single built piece that must stand on its builder's own land? */
export function isLandBoundPiece(prefabId: string): boolean {
  const prefab = getPrefab(prefabId);
  return !!prefab && prefabId !== FIRE_PIT_ID && !isStructure(prefabId) && !isCarriedPrefab(prefab);
}

/** Is all the ground under a single piece the actor's own? */
function checkPiece(q: StructureCheck, prefab: Prefab): StructureVerdict {
  const plots = q.plots ?? loadLandPlots();
  // The first plot over a block owns it, as in `getPlotAtCell`.
  const held = new Map<string, LandPlot | undefined>();
  const holder = (tx: number, tz: number) => {
    const { cx, cz } = tangentToCell(tx, tz);
    const k = `${cx}:${cz}`;
    if (!held.has(k)) {
      held.set(k, plots.find(({ cellRect: r }) => cx >= r.cx0 && cx < r.cx1 && cz >= r.cz0 && cz < r.cz1));
    }
    return held.get(k);
  };
  const mine = (p?: LandPlot) => !!p && p.ownerId === q.actorId && plotKind(p) === 'private';
  // On the Earth placed pieces are always drawn unturned, whatever yaw was saved.
  const { frame } = pieceFrame(q.dir, q.yaw, q.world ?? 'earth');
  const w = prefab.width / 2, d = prefab.depth / 2;
  const nr = Math.ceil(prefab.width / PIECE_SAMPLE_M), nf = Math.ceil(prefab.depth / PIECE_SAMPLE_M);
  for (let i = 0; i <= nr; i++) {
    for (let j = 0; j <= nf; j++) {
      const { tx, tz } = normalToTangent(siteToNormal(frame, -w + (2 * w * i) / nr, -d + (2 * d * j) / nf), q.world);
      const here = holder(tx, tz);
      if (mine(here)) continue;
      if (here) {
        return no(plotKind(here) === 'commons'
          ? 'This is public land. Build on your own land.'
          : "Part of this would stand on another player's land. Move it onto your own.");
      }
      const s = PIECE_EDGE_SLACK_M;
      if ([-s, 0, s].some((x) => [-s, 0, s].some((z) => mine(holder(tx + x, tz + z))))) continue;
      return no('This must stand wholly on your own land. Move it onto your land, or claim this ground with the Boundary Marker.');
    }
  }
  return { ok: true };
}

/** The world something stands on. */
const on = (p: { world?: LandWorldId }): LandWorldId => p.world ?? 'earth';

function checkSpacing(q: StructureCheck, label: string): StructureVerdict {
  const village = on(q) === 'earth' ? villageLandmark(q.prefabId) : null;
  let nearest = village ? arcMetres(q.dir, village) : Infinity;
  let name = `the village ${label}`;
  for (const o of q.others) {
    if (o.prefabId !== q.prefabId || o.placementId === q.ignoreId || !o.localNormal || on(o) !== on(q)) continue;
    const d = arcMetres(q.dir, o.localNormal, q.world);
    if (d < nearest) { nearest = d; name = `the next ${label}`; }
  }
  if (nearest >= LANDMARK_SPACING_M) return { ok: true };
  return no(`A ${label} must be ${LANDMARK_SPACING_M} m or more from any other. ${name[0].toUpperCase()}${name.slice(1)} is ${Math.round(nearest)} m away.`);
}

/** Is this spot of the land grid (m) under one of the village's own buildings? */
export function underVillageBuilding(tx: number, tz: number): boolean {
  const { halfW, halfD } = buildingShape(BLANK_BAR_ID)!;
  if (Math.abs(tx - BAR_RIGHT_M) < halfW && Math.abs(tz - BAR_FORWARD_M) < halfD) return true;
  const shop = workshopSite();
  return Math.hypot(tx - shop.tx, tz - shop.tz) < WORKSHOP_CLEAR_M
    || homeHutSpots().some((h) => Math.hypot(tx - h.x, tz - h.z) < HUT_R);
}

/** Does the village itself stand here: its bar, workshop, The Raven, or a villager's hut? */
function hitsVillage(q: StructureCheck, s: BuildingShape): boolean {
  if (on(q) !== 'earth') return false;
  const grid = getEarthLocalSiteFrame(WORLD_GRID_ORIGIN_ANCHOR);
  const bar = villageLandmark(BLANK_BAR_ID)!;
  if (hitsAnother({
    ...q,
    others: [{ placementId: 'village-bar', prefabId: BLANK_BAR_ID, localNormal: bar, yaw: yawFacing(bar, grid.forward), createdAt: 0 }],
  }, s)) return true;
  const frame = structureFrame(q.dir, q.yaw);
  for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) {
    if (isUnderRaven(siteToNormal(frame, (s.halfW * i) / 2, (s.halfD * j) / 2))) return true;
  }
  const shop = workshopSite();
  return [
    { x: shop.tx, z: shop.tz, r: WORKSHOP_CLEAR_M },
    ...homeHutSpots().map((h) => ({ ...h, r: HUT_ROOF_R })),
  ].some((c) => {
    const at = normalToSite(frame, siteToNormal(grid, c.x, c.z));
    if (!at) return false;
    return Math.hypot(Math.max(0, Math.abs(at.r) - s.halfW), Math.max(0, Math.abs(at.f) - s.halfD)) < c.r;
  });
}

/** Would the walls run through a building that already stands? */
function hitsAnother(q: StructureCheck, s: BuildingShape): boolean {
  const frame = structureFrame(q.dir, q.yaw, q.world);
  for (const o of q.others) {
    if (o.placementId === q.ignoreId || !o.localNormal || on(o) !== on(q)) continue;
    const os = buildingShape(o.prefabId);
    if (!os || arcMetres(q.dir, o.localNormal, q.world) > Math.hypot(s.halfW, s.halfD) + Math.hypot(os.halfW, os.halfD)) continue;
    const of = structureFrame(o.localNormal, o.yaw, o.world);
    const overlaps = (a: BuildingShape, af: typeof frame, b: BuildingShape, bf: typeof frame) => {
      for (let i = 0; i <= 8; i++) for (let j = 0; j <= 8; j++) {
        const at = normalToSite(bf, siteToNormal(af, a.halfW * (i / 4 - 1), a.halfD * (j / 4 - 1)));
        if (at && Math.abs(at.r) < b.halfW - 0.05 && Math.abs(at.f) < b.halfD - 0.05) return true;
      }
      return false;
    };
    if (overlaps(s, frame, os, of) || overlaps(os, of, s, frame)) return true;
  }
  return false;
}

const siteCache = new Map<string, JettySiteResult>();
/** The berth of a jetty placed at `dir` facing `yaw`, remembered per spot. */
export function jettySiteAt(dir: Vec3, yaw: number): JettySiteResult {
  const key = `${dir[0]},${dir[1]},${dir[2]},${yaw}`;
  let r = siteCache.get(key);
  if (!r) {
    r = findJettySite(dir, structureFrame(dir, yaw).forward);
    if (siteCache.size > 200) siteCache.clear();
    siteCache.set(key, r);
  }
  return r;
}

/** May `actorId` raise (or move) this here? Carried things and Fire Pits need no land of your own. */
export function checkStructure(q: StructureCheck): StructureVerdict {
  if (!isStructure(q.prefabId)) {
    const prefab = getPrefab(q.prefabId);
    return prefab && isLandBoundPiece(q.prefabId) ? checkPiece(q, prefab) : { ok: true };
  }
  if (q.prefabId === JETTY_ID) {
    if (on(q) !== 'earth') return no('A jetty needs a shore, and there is no water here.');
    const spaced = checkSpacing(q, 'jetty');
    if (spaced.ok === false) return spaced;
    const found = jettySiteAt(q.dir, q.yaw);
    if (found.ok === false) return no(found.reason);
    const { jettyStart, jettyDir, jettyLength } = found.site;
    for (let m = 0; m <= jettyLength; m += 1) {
      const t = normalToTangent(travel(jettyStart, jettyDir, m));
      const plot = getPlotAtTangent(t.tx, t.tz);
      if (plot && plotKind(plot) === 'private' && plot.ownerId !== q.actorId) {
        return no("The jetty would cross another player's land.");
      }
    }
    return { ok: true };
  }
  const s = buildingShape(q.prefabId);
  if (!s) return { ok: true };
  const isBar = q.prefabId === BLANK_BAR_ID;
  if (isBar) {
    const spaced = checkSpacing(q, 'bar');
    if (spaced.ok === false) return spaced;
  }
  const land = checkLand(q, s, isBar ? 'bar' : 'house', isBar ? BAR_MIN_BLOCKS : HOUSE_MIN_BLOCKS);
  if (land.ok === false) return land;
  if (hitsVillage(q, s)) return no('A village building stands here.');
  if (hitsAnother(q, s)) return no('Another building already stands here.');
  const { drop } = fitToGround(structureFrame(q.dir, q.yaw, q.world), s);
  if (drop > s.maxDropM) {
    return no(`The ground is too steep here (${drop.toFixed(1)} m from side to side). Find a flatter spot.`);
  }
  return { ok: true };
}

/** Older first; the id settles a tie, so every peer picks the same one. */
function elder(a: PlacedStructure, b: PlacedStructure): number {
  return a.createdAt - b.createdAt || (a.placementId < b.placementId ? -1 : 1);
}

/**
 * Bars and jetties that lost their 800 m to an older one (two players
 * building while apart). They are not raised on any peer.
 */
export function crowdedOut<T extends PlacedStructure>(list: readonly T[]): Set<string> {
  const out = new Set<string>();
  const kept: T[] = [];
  for (const rec of list.filter((r) => isSpaced(r.prefabId) && r.localNormal).sort(elder)) {
    const clash = kept.some((k) => k.prefabId === rec.prefabId && on(k) === on(rec) && arcMetres(k.localNormal!, rec.localNormal!, rec.world) < LANDMARK_SPACING_M);
    if (clash) out.add(rec.placementId); else kept.push(rec);
  }
  return out;
}

/** The name on a bar's sign, safe to draw: trimmed, one line, 32 letters. */
export const STRUCTURE_NAME_MAX = 32;
export function cleanStructureName(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  // eslint-disable-next-line no-control-regex
  return [...raw.replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, ' ').replace(/\s+/g, ' ').trim()]
    .slice(0, STRUCTURE_NAME_MAX).join('').trim();
}
