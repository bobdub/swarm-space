/**
 * groundMap — what the map shows of the Moon or a planet once you are down on
 * it: its hills, the squares land is claimed in, who holds which, what is
 * built, who walks there and where The Raven stands. Directions are those of
 * the world's own frame, so the map lies still while the world turns.
 */
import { isCindraLava } from './cindraLava';
import { getEarthPose, type EarthPose, type Vec3 } from './earth';
import { toFrame } from './footing';
import { getNorthFrame, unprojectFromMap, type NorthFrame } from './mapProjection';
import { isPeerMuted } from './mutedPeersStore';
import { BLANK_BAR_ID, USER_HOUSE_ID } from './prefabHouseCatalog';
import { groundOver, landUnder, landWorldFrame, worldRadius, type LandWorldId } from './worldGround';
import { originOf } from '@/lib/raven/ship/berth';
import { getRaven } from '@/lib/raven/ship/flight';
import { blockStatus, type BlockStatus } from '@/lib/world/boundaryMarker';
import { landFaceAt, landWorldOfTangent, normalToTangent, tangentDirection, tangentOnFace } from '@/lib/world/landGrid';
import { PLOT_CELL, loadLandPlots, plotKind, tangentToCell, type LandPlot } from '@/lib/world/landPlots';
import { placementLocalDir, placementWorld } from '@/lib/world/placementController';
import { crowdedPlacements } from '@/lib/world/standingStructures';
import { isPlacementSuppressed, listPlacements } from '@/lib/world/worldPlacementsStore';

/** The worlds that have a ground map. The Earth has its own. */
export type GroundWorld = Exclude<LandWorldId, 'earth'>;

type Rgb = readonly [number, number, number];
/** Its lowest and highest ground (m over its radius), and the colours they are drawn in. */
const RELIEF: Record<GroundWorld, { from: number; to: number; low: Rgb; high: Rgb }> = {
  moon: { from: -9, to: 4, low: [74, 74, 80], high: [190, 188, 184] },
  cindra: { from: 0, to: 26, low: [66, 44, 46], high: [196, 112, 72] },
  verdane: { from: -18, to: 27, low: [34, 78, 74], high: [150, 188, 128] },
  nivara: { from: -7, to: 12, low: [66, 112, 158], high: [226, 240, 250] },
};
/** How strongly a slope is shaded. */
const SHADE = 1.1;
/** What glows in Cindra's cracks kills, so it is drawn where it burns, and looked for this closely (m). */
const LAVA: Rgb = [255, 96, 24];
const LAVA_STEP_M = 4;
/** With points of the map further apart than this (m) the cracks are too thin to draw. */
const LAVA_TO_M = 8;

/**
 * The ground `range` m each way round `frame.up`, `cells` by `cells`, north
 * up, as RGBA. Higher is lighter, slopes are lit from the north-west, and
 * Cindra's lava glows.
 */
export function paintRelief(world: GroundWorld, frame: NorthFrame, range: number, cells: number): Uint8ClampedArray {
  const radius = worldRadius(world);
  const { from, to, low, high } = RELIEF[world];
  const step = (range * 2) / cells;
  // One more each way, to tell the slope at the edge.
  const wide = cells + 1;
  const heights = new Float32Array(wide * wide);
  for (let y = 0; y < wide; y++) {
    for (let x = 0; x < wide; x++) {
      heights[y * wide + x] = groundOver(unprojectFromMap(frame, (x + 0.5) * step - range, range - (y + 0.5) * step, radius), world);
    }
  }
  const looks = world === 'cindra' && step <= LAVA_TO_M ? Math.ceil(step / LAVA_STEP_M) : 0;
  /** Does any of the ground this point of the map stands for burn? */
  const burns = (x: number, y: number): boolean => {
    for (let j = 0; j < looks; j++) {
      for (let i = 0; i < looks; i++) {
        const n = unprojectFromMap(frame, (x + (i + 0.5) / looks) * step - range, range - (y + (j + 0.5) / looks) * step, radius);
        if (isCindraLava(n)) return true;
      }
    }
    return false;
  };
  const out = new Uint8ClampedArray(cells * cells * 4);
  for (let y = 0; y < cells; y++) {
    for (let x = 0; x < cells; x++) {
      const h = heights[y * wide + x];
      const east = (heights[y * wide + x + 1] - h) / step;
      const south = (heights[(y + 1) * wide + x] - h) / step;
      const light = Math.max(0.45, Math.min(1.5, 1 + (east + south) * SHADE));
      const k = Math.max(0, Math.min(1, (h - from) / (to - from)));
      const i = (y * cells + x) * 4;
      const hot = burns(x, y);
      for (let c = 0; c < 3; c++) out[i + c] = hot ? LAVA[c] : (low[c] + (high[c] - low[c]) * k) * light;
      out[i + 3] = 255;
    }
  }
  return out;
}

export type PlotLook = 'mine' | 'others' | 'public';
/** A rectangle of land, by the ways to its corners. */
export interface MapPlot { corners: Vec3[]; look: PlotLook }

const lookOf = (plot: LandPlot, selfId: string): PlotLook =>
  (plotKind(plot) === 'commons' ? 'public' : plot.ownerId === selfId ? 'mine' : 'others');

/** All the land held on a world. */
export function plotsOn(world: GroundWorld, selfId: string): MapPlot[] {
  return loadLandPlots()
    .filter(({ cellRect: r }) => landWorldOfTangent((r.cx0 + 0.5) * PLOT_CELL) === world)
    .map((plot) => {
      const { cx0, cz0, cx1, cz1 } = plot.cellRect;
      return {
        corners: ([[cx0, cz0], [cx1, cz0], [cx1, cz1], [cx0, cz1]] as const).map(([x, z]) => tangentDirection(x * PLOT_CELL, z * PLOT_CELL)),
        look: lookOf(plot, selfId),
      };
    });
}

/** This far round the world from you (as a cosine) the flat map is torn open: the one point opposite you is its whole rim. */
const TORN = -0.9;
/** Does land with these corners reach the ground opposite `n`, where it has no true shape on the map? */
export function isOpposite(corners: readonly Vec3[], n: Vec3): boolean {
  const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  if (corners.some((c) => dot(c, n) < TORN)) return true;
  // Land so wide that it lies all round that point with its corners clear of it.
  if (corners.reduce((sum, c) => sum + dot(c, n), 0) >= 0) return false;
  const sides = corners.map((a, i) => {
    const b = corners[(i + 1) % corners.length];
    return dot([a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], n);
  });
  return sides.every((s) => s > 0) || sides.every((s) => s < 0);
}

/** The faces of the land grid that reach within `reach` m of `n`. */
function facesNear(world: GroundWorld, n: Vec3, reach: number): number[] {
  const frame = getNorthFrame(n);
  const faces = new Set([landFaceAt(n, world)]);
  for (const far of [reach / 2, reach]) {
    for (let k = 0; k < 16; k++) {
      const a = (k * Math.PI) / 8;
      faces.add(landFaceAt(unprojectFromMap(frame, Math.cos(a) * far, Math.sin(a) * far, worldRadius(world)), world));
    }
  }
  return [...faces];
}

/** The lines between the blocks within `reach` m of `n`, each as the ways to points along it. Every face has its own, and they end where it does. */
export function blockLines(world: GroundWorld, n: Vec3, reach: number): Vec3[][] {
  const count = Math.ceil(reach / PLOT_CELL);
  const faces = facesNear(world, n, reach);
  /** Blocks from one point of a line to the next: every one near a join, to end close to it. */
  const stride = faces.length > 1 ? 1 : 4;
  const lines: Vec3[][] = [];
  for (const face of faces) {
    const { tx, tz } = tangentOnFace(n, face);
    const { cx, cz } = tangentToCell(tx, tz);
    const run = (at: (along: number) => [number, number]) => {
      let line: Vec3[] = [];
      for (let along = -count; along <= count + stride; along += stride) {
        const [x, z] = at(along);
        const d = tangentDirection(x * PLOT_CELL, z * PLOT_CELL);
        if (landFaceAt(d, world) === face) line.push(d);
        else if (line.length) { lines.push(line); line = []; }
      }
      if (line.length) lines.push(line);
    };
    for (let i = -count; i <= count + 1; i++) {
      run((along) => [cx + i, cz + along]);
      run((along) => [cx + along, cz + i]);
    }
  }
  return lines.filter((l) => l.length > 1);
}

export interface MapBuild { key: string; n: Vec3; kind: 'house' | 'bar' | 'piece' }
/** What stands on a world, but for what this device hides. */
export function buildsOn(world: GroundWorld): MapBuild[] {
  const lost = crowdedPlacements();
  return listPlacements()
    .filter((r) => placementWorld(r) === world && !lost.has(r.placementId) && !isPeerMuted(r.actorId) && !isPlacementSuppressed(r))
    .map((r) => ({
      key: r.placementId, n: placementLocalDir(r),
      kind: r.prefabId === USER_HOUSE_ID ? 'house' : r.prefabId === BLANK_BAR_ID ? 'bar' : 'piece',
    }));
}

/** Which way The Raven stands (or hangs in the air) on this world, or null when she is elsewhere. In the air she is where the last step left her, so `pose` is that step's. */
export function ravenOn(world: LandWorldId, pose: EarthPose = getEarthPose()): Vec3 | null {
  const raven = getRaven();
  if (!raven || raven.inSpace() || raven.world().id !== world) return null;
  const stood = raven.landed();
  const c = stood ? originOf(stood.pose) : toFrame(landWorldFrame(world, pose), originOf(raven.now().pose));
  const l = Math.hypot(c[0], c[1], c[2]) || 1;
  return [c[0] / l, c[1] / l, c[2] / l];
}

/** Which way a point of the scene lies on this world, or null when it is not there. */
export function placeOn(world: GroundWorld, point: Vec3, pose: EarthPose = getEarthPose()): Vec3 | null {
  const at = landUnder(point, pose);
  return at.world === world ? at.n : null;
}

/** What the block under your feet is to you. */
export function blockUnder(world: GroundWorld, n: Vec3, selfId: string): BlockStatus {
  const { tx, tz } = normalToTangent(n, world);
  const { cx, cz } = tangentToCell(tx, tz);
  return blockStatus(cx, cz, selfId).status;
}
