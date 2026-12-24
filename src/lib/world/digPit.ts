/**
 * digPit — where a hole goes on the land grid.
 *
 * There is one hole to a land block, in the middle of it, so the whole
 * opening lies inside whoever claimed the block.
 */
import type { Vec3 } from '@/lib/brain/earth';
import { isBeachAt } from '@/lib/brain/beach';
import { getVolcanoOrgan, SHARED_VOLCANO_ANCHOR_ID } from '@/lib/brain/volcanoOrgan';
import { normalToTangent, tangentToSurfaceLocal } from '@/lib/world/landGrid';
import { PLOT_CELL, getPlotAtCell, plotKind, tangentToCell } from '@/lib/world/landPlots';
import { landRecordsReadable } from '@/lib/world/landClaimsStore';
import {
  hydrateCarvedCells,
  listCarvedCells,
  liveDepth,
  replaceCarvedCells,
  type CarvedCell,
} from '@/lib/world/carvedCellsStore';

export interface DigSpot {
  cellKey: string;
  /** Earth-local unit normal of the hole's centre. */
  normal: Vec3;
  cx: number;
  cz: number;
}

/** The middle of a land block, where its hole is, as an Earth-local unit normal. */
export function blockPitNormal(cx: number, cz: number): Vec3 {
  const p = tangentToSurfaceLocal((cx + 0.5) * PLOT_CELL, (cz + 0.5) * PLOT_CELL);
  const l = Math.hypot(p[0], p[1], p[2]) || 1;
  return [p[0] / l, p[1] / l, p[2] / l];
}

/** The hole belonging to the land block under an Earth-local direction. */
export function digSpotAt(localNormal: Vec3): DigSpot {
  const t = normalToTangent(localNormal);
  const { cx, cz } = tangentToCell(t.tx, t.tz);
  return { cellKey: `block:${cx}:${cz}`, normal: blockPitNormal(cx, cz), cx, cz };
}

/**
 * Remove every saved hole that is not on claimed private land (unclaimed
 * ground, roads, the pond, the beach), and move the rest to the middle of
 * their block. Does nothing when the land records cannot be read. Returns
 * how many holes were removed.
 */
export function sweepUnownedPits(): number {
  if (!landRecordsReadable()) return 0;
  hydrateCarvedCells();
  const all = listCarvedCells();
  if (all.length === 0) return 0;
  const volcano = getVolcanoOrgan(SHARED_VOLCANO_ANCHOR_ID);
  const kept = new Map<string, CarvedCell>();
  let removed = 0;
  for (const cell of all) {
    const spot = digSpotAt(cell.normal);
    const plot = getPlotAtCell(spot.cx, spot.cz);
    if (!plot || plotKind(plot) === 'commons' || isBeachAt(cell.normal, volcano)) {
      removed += 1;
      continue;
    }
    const prev = kept.get(spot.cellKey);
    if (!prev || liveDepth(cell) > liveDepth(prev)) {
      kept.set(spot.cellKey, { ...cell, cellKey: spot.cellKey, normal: spot.normal });
    }
  }
  replaceCarvedCells([...kept.values()]);
  return removed;
}
