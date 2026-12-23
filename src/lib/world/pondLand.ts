/**
 * pondLand — the village pond is public land.
 *
 * Every block the pond touches is a standing `commons` plot, the same public
 * ground as a road: anyone may walk, fish and scoop water there, nobody may
 * claim it, dig it up or build on it. It is a fixed place, so every device
 * works it out alike and nothing is claimed, sent or stored.
 */
import { WALL_PITCH, WORLD_GRID_ORIGIN_ANCHOR } from './buildGrid';
import { POND_CENTRE, POND_RIM_M } from '@/lib/brain/nature/pond';
import type { LandPlot } from './landPlots';

const CELL = WALL_PITCH;
const POND_OWNER = 'village';

/** Does the block's square touch the village pond? (The pond sits on the grid-origin anchor.) */
export function blockTouchesPond(cx: number, cz: number): boolean {
  const x0 = cx * CELL, z0 = cz * CELL;
  const nx = Math.max(x0, Math.min(POND_CENTRE.right, x0 + CELL));
  const nz = Math.max(z0, Math.min(POND_CENTRE.forward, z0 + CELL));
  return Math.hypot(nx - POND_CENTRE.right, nz - POND_CENTRE.forward) < POND_RIM_M;
}

let plots: LandPlot[] | null = null;

/** The pond's blocks as public plots: equal rows are joined into one. */
export function pondPlots(): LandPlot[] {
  if (plots) return plots;
  const lo = (v: number) => Math.floor((v - POND_RIM_M) / CELL);
  const hi = (v: number) => Math.floor((v + POND_RIM_M) / CELL);
  const out: LandPlot[] = [];
  for (let cz = lo(POND_CENTRE.forward); cz <= hi(POND_CENTRE.forward); cz++) {
    const row: number[] = [];
    for (let cx = lo(POND_CENTRE.right); cx <= hi(POND_CENTRE.right); cx++) if (blockTouchesPond(cx, cz)) row.push(cx);
    if (!row.length) continue;
    const cx0 = row[0], cx1 = row[row.length - 1] + 1;
    const last = out[out.length - 1]?.cellRect;
    if (last && last.cx0 === cx0 && last.cx1 === cx1 && last.cz1 === cz) { last.cz1 = cz + 1; continue; }
    out.push({
      id: `pond:${cz}`,
      ownerId: POND_OWNER,
      cellRect: { cx0, cz0: cz, cx1, cz1: cz + 1 },
      anchorId: WORLD_GRID_ORIGIN_ANCHOR,
      priceSwarm: 0,
      claimedAt: 0,
      unlocksLandmarks: false,
      kind: 'commons',
      label: 'Village pond · public land',
    });
  }
  plots = out;
  return out;
}

export function isPondPlot(plot: Pick<LandPlot, 'id'> | null | undefined): boolean {
  return !!plot?.id.startsWith('pond:');
}
