/**
 * landFences — where the picket fence and owner sign stand round private land.
 *
 * Pure geometry over `landPlots`: blocks of one owner that touch form a
 * holding and its outer edges get one fence panel each. Every side of a
 * holding has an opening to walk in by, and the opening nearest the village
 * is the gate, where the sign with the owner's name hangs. Everything is derived
 * from the shared claims, so every peer draws the same fence with nothing
 * extra stored or sent. Commons (roads) are public ground and get no fence.
 */
import { EARTH_RADIUS, getEarthLocalSiteFrame, type Vec3 } from '@/lib/brain/earth';
import { groundElevationAt } from '@/lib/brain/groundHeight';
import { WORLD_GRID_ORIGIN_ANCHOR } from '@/lib/world/buildGrid';
import { tangentToSurfaceLocal } from '@/lib/world/landPermissions';
import { PLOT_CELL, plotKind, type LandPlot } from '@/lib/world/landPlots';

/** Fences stand this far inside the line, so two neighbours never share one. */
export const FENCE_INSET_M = 0.06;
/** A build this close to a panel replaces it (a house wall on the line, a stand). */
export const FENCE_CLEARANCE_M = 0.8;

/** One 2.5 m side of a block on the outside of a holding. */
export interface FenceEdge {
  key: string;
  ownerId: string;
  /** The owned block this side belongs to. */
  cx: number;
  cz: number;
  /** Outward direction along the grid's right (ox) and forward (oz) axes. */
  ox: -1 | 0 | 1;
  oz: -1 | 0 | 1;
  /** True where the fence leaves a way in: one panel on each side of the holding. */
  open: boolean;
  /** True on the one opening that carries the owner's sign. */
  gate: boolean;
}

export interface LandHolding {
  key: string;
  ownerId: string;
  blocks: number;
  /** Middle of one of its own blocks nearest the holding's centre (tangent metres). */
  centre: { tx: number; tz: number };
  edges: FenceEdge[];
}

const SIDES = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const;

/** Midpoint of an edge, in tangent metres. */
export function edgeMid(e: Pick<FenceEdge, 'cx' | 'cz' | 'ox' | 'oz'>): { tx: number; tz: number } {
  return { tx: (e.cx + 0.5 + e.ox * 0.5) * PLOT_CELL, tz: (e.cz + 0.5 + e.oz * 0.5) * PLOT_CELL };
}

/**
 * The edge nearest a grid position. Ties go to the lowest key, so peers
 * that found the blocks in another order agree.
 */
function closest(edges: FenceEdge[], to: { tx: number; tz: number }): FenceEdge {
  const far = (e: FenceEdge) => { const m = edgeMid(e); return Math.hypot(m.tx - to.tx, m.tz - to.tz); };
  return edges.reduce((best, e) => {
    const d = far(e) - far(best);
    return d < -1e-6 || (d <= 1e-6 && e.key < best.key) ? e : best;
  });
}

/** Group private blocks into holdings and find each one's outer edges, openings and gate. */
export function landHoldings(plots: LandPlot[]): LandHolding[] {
  // First plot over a block owns it, the same rule as `getPlotAtCell`.
  const owner = new Map<string, { cx: number; cz: number; ownerId: string | null }>();
  for (const p of plots) {
    const ownerId = plotKind(p) === 'private' ? p.ownerId : null;
    for (let cz = p.cellRect.cz0; cz < p.cellRect.cz1; cz++) {
      for (let cx = p.cellRect.cx0; cx < p.cellRect.cx1; cx++) {
        const k = `${cx}:${cz}`;
        if (!owner.has(k)) owner.set(k, { cx, cz, ownerId });
      }
    }
  }

  const out: LandHolding[] = [];
  const seen = new Set<string>();
  for (const [k, start] of owner) {
    if (!start.ownerId || seen.has(k)) continue;
    seen.add(k);
    const cells = [start];
    const edges: FenceEdge[] = [];
    for (let i = 0; i < cells.length; i++) {
      const c = cells[i];
      for (const [ox, oz] of SIDES) {
        const nk = `${c.cx + ox}:${c.cz + oz}`;
        const next = owner.get(nk);
        if (next?.ownerId === start.ownerId) {
          if (!seen.has(nk)) { seen.add(nk); cells.push(next); }
        } else {
          edges.push({ key: `${c.cx}:${c.cz}:${ox}:${oz}`, ownerId: start.ownerId, cx: c.cx, cz: c.cz, ox, oz, open: false, gate: false });
        }
      }
    }

    let sx = 0, sz = 0;
    for (const c of cells) { sx += c.cx; sz += c.cz; }
    sx /= cells.length; sz /= cells.length;
    let mid = cells[0];
    for (const c of cells) {
      const d = Math.hypot(c.cx - sx, c.cz - sz) - Math.hypot(mid.cx - sx, mid.cz - sz);
      if (d < -1e-6 || (d <= 1e-6 && (c.cz - mid.cz || c.cx - mid.cx) < 0)) mid = c;
    }
    const centre = { tx: (mid.cx + 0.5) * PLOT_CELL, tz: (mid.cz + 0.5) * PLOT_CELL };

    // One opening per side, in line with the middle of the land; the one
    // nearest the village (the grid's origin) is the gate.
    const openings = SIDES.map(([ox, oz]) => {
      const e = closest(edges.filter((x) => x.ox === ox && x.oz === oz), centre);
      e.open = true;
      return e;
    });
    const gate = closest(openings, { tx: 0, tz: 0 });
    gate.gate = true;

    out.push({
      key: `${start.ownerId}:${gate.key}`,
      ownerId: start.ownerId,
      blocks: cells.length,
      centre,
      edges,
    });
  }
  return out;
}

function unit(v: Vec3): Vec3 {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}

/** Earth-local unit normal of a point on the land grid. */
export function tangentToNormal(tx: number, tz: number): Vec3 {
  return unit(tangentToSurfaceLocal(tx, tz));
}

/** The point on the drawn ground (Earth-local metres) at grid position (tx, tz). */
function groundPoint(tx: number, tz: number): Vec3 {
  const n = tangentToNormal(tx, tz);
  const r = EARTH_RADIUS + groundElevationAt(n);
  return [n[0] * r, n[1] * r, n[2] * r];
}

/** Grid position of an Earth-local normal, or null on the far side of the planet. */
export function normalToTangent(n: Vec3): { tx: number; tz: number } | null {
  const f = getEarthLocalSiteFrame(WORLD_GRID_ORIGIN_ANCHOR);
  const dot = (a: Vec3) => a[0] * n[0] + a[1] * n[1] + a[2] * n[2];
  if (dot(f.normal) <= 0) return null;
  const r = EARTH_RADIUS + groundElevationAt(n);
  return { tx: dot(f.right) * r, tz: dot(f.forward) * r };
}

/**
 * Column-major Earth-local transform of a panel: x runs along the fence
 * (0 → `PLOT_CELL`) from ground to ground, y is up, z points out of the land.
 */
export function fencePanelMatrix(e: Pick<FenceEdge, 'cx' | 'cz' | 'ox' | 'oz'>): number[] {
  const m = edgeMid(e);
  const tx = m.tx - e.ox * FENCE_INSET_M;
  const tz = m.tz - e.oz * FENCE_INSET_M;
  // up × outward, with right × up = −forward on this grid.
  const ax = -e.oz * (PLOT_CELL / 2);
  const az = e.ox * (PLOT_CELL / 2);
  const a = groundPoint(tx - ax, tz - az);
  const b = groundPoint(tx + ax, tz + az);
  const x: Vec3 = [(b[0] - a[0]) / PLOT_CELL, (b[1] - a[1]) / PLOT_CELL, (b[2] - a[2]) / PLOT_CELL];
  const y = unit([a[0] + b[0], a[1] + b[1], a[2] + b[2]]);
  const z = unit([x[1] * y[2] - x[2] * y[1], x[2] * y[0] - x[0] * y[2], x[0] * y[1] - x[1] * y[0]]);
  return [...x, 0, ...y, 0, ...z, 0, ...a, 1];
}

/** Is something built on this side, so a panel would run through it? */
export function edgeBlocked(e: FenceEdge, builds: ReadonlyArray<{ tx: number; tz: number }>): boolean {
  const m = edgeMid(e);
  const half = PLOT_CELL / 2;
  return builds.some((b) => {
    const along = Math.max(0, Math.abs(e.ox ? b.tz - m.tz : b.tx - m.tx) - half);
    const across = Math.abs(e.ox ? b.tx - m.tx : b.tz - m.tz);
    return Math.hypot(along, across) < FENCE_CLEARANCE_M;
  });
}
