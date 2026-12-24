/**
 * landFences — where the picket fence and owner sign stand round private land.
 *
 * Pure geometry over `landPlots`: blocks of one owner that touch form a
 * holding and its outer edges get one fence panel each. Every side of a
 * holding has an opening to walk in by, and the opening nearest the village
 * (on another world, its north pole) is the gate, where the sign with the owner's name hangs. Everything is derived
 * from the shared claims, so every peer draws the same fence with nothing
 * extra stored or sent. Commons (roads) are public ground and get no fence,
 * except the NPC village's own plot.
 */
import type { Vec3 } from '@/lib/brain/earth';
import {
  blocksAcrossJoin, chordMetres, drawnGroundRadius, joinLinks, landFaceOfTangent, landFaces, landWorldHome,
  landWorldOfBlock, landWorldOfFace, landWorldOfTangent, normalToTangent, tangentDirection, tangentOnFace,
  tangentToSurfaceLocal, type LandWorldId,
} from '@/lib/world/landGrid';
import { PLOT_CELL, plotKind, type LandPlot } from '@/lib/world/landPlots';
import { isVillagePlot } from '@/lib/world/villageLand';

/** Fences stand this far inside the line, so two neighbours never share one. */
export const FENCE_INSET_M = 0.06;
/** A panel gives way to a build whose footprint comes this close to it. */
export const FENCE_CLEARANCE_M = 0.1;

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
  world: LandWorldId;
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
 * The edge with the smallest distance. Ties go to the lowest key, so peers
 * that found the blocks in another order agree.
 */
function closest(edges: FenceEdge[], far: (mid: { tx: number; tz: number }) => number): FenceEdge {
  return edges.reduce((best, e) => {
    const d = far(edgeMid(e)) - far(edgeMid(best));
    return d < -1e-6 || (d <= 1e-6 && e.key < best.key) ? e : best;
  });
}

/** Group private blocks (and the NPC village's plot) into holdings and find each one's outer edges, openings and gate. */
export function landHoldings(plots: LandPlot[]): LandHolding[] {
  // First plot over a block owns it, the same rule as `getPlotAtCell`.
  const owner = new Map<string, { cx: number; cz: number; ownerId: string | null }>();
  for (const p of plots) {
    const ownerId = plotKind(p) === 'private' || isVillagePlot(p) ? p.ownerId : null;
    for (let cz = p.cellRect.cz0; cz < p.cellRect.cz1; cz++) {
      for (let cx = p.cellRect.cx0; cx < p.cellRect.cx1; cx++) {
        const k = `${cx}:${cz}`;
        if (!owner.has(k)) owner.set(k, { cx, cz, ownerId });
      }
    }
  }

  const links = joinLinks([...owner.values()].filter((c) => c.ownerId));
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
        } else if (!blocksAcrossJoin(c.cx, c.cz, ox, oz).some((o) => owner.get(`${o.cx}:${o.cz}`)?.ownerId === start.ownerId)) {
          edges.push({ key: `${c.cx}:${c.cz}:${ox}:${oz}`, ownerId: start.ownerId, cx: c.cx, cz: c.cz, ox, oz, open: false, gate: false });
        }
      }
      // Land that goes on across a join of the grid is one holding.
      for (const nk of links.get(`${c.cx}:${c.cz}`) ?? []) {
        const next = owner.get(nk)!;
        if (next.ownerId === start.ownerId && !seen.has(nk)) { seen.add(nk); cells.push(next); }
      }
    }

    // Measure on one face of the grid: the one with most of the land.
    const faceOf = (c: { cx: number }) => landFaceOfTangent((c.cx + 0.5) * PLOT_CELL);
    const count = new Map<number, number>();
    for (const c of cells) count.set(faceOf(c), (count.get(faceOf(c)) ?? 0) + 1);
    const face = [...count].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0][0];
    const main = cells.filter((c) => faceOf(c) === face);
    let sx = 0, sz = 0;
    for (const c of main) { sx += c.cx; sz += c.cz; }
    sx /= main.length; sz /= main.length;
    let mid = main[0];
    for (const c of main) {
      const d = Math.hypot(c.cx - sx, c.cz - sz) - Math.hypot(mid.cx - sx, mid.cz - sz);
      if (d < -1e-6 || (d <= 1e-6 && (c.cz - mid.cz || c.cx - mid.cx) < 0)) mid = c;
    }
    const centre = { tx: (mid.cx + 0.5) * PLOT_CELL, tz: (mid.cz + 0.5) * PLOT_CELL };

    const world = landWorldOfFace(face);
    const home = landWorldHome(world);
    // One opening per side, in line with the middle of the land; the one
    // nearest the village is the gate.
    const openings = SIDES.flatMap(([ox, oz]) => {
      const side = edges.filter((x) => x.ox === ox && x.oz === oz && faceOf(x) === face);
      if (side.length === 0) return []; // that side runs on across a join
      const e = closest(side, (m) => Math.hypot(m.tx - centre.tx, m.tz - centre.tz));
      e.open = true;
      return [e];
    });
    const gate = closest(openings.length > 0 ? openings : edges, (m) => chordMetres(tangentDirection(m.tx, m.tz), home));
    gate.open = true;
    gate.gate = true;

    out.push({
      key: `${start.ownerId}:${gate.key}`,
      world,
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

/** Unit normal of a point on the land grid, in the frame of its world. */
export function tangentToNormal(tx: number, tz: number): Vec3 {
  return unit(tangentToSurfaceLocal(tx, tz));
}

/** The point on the drawn ground (metres in the frame of its world) at grid position (tx, tz). */
function groundPoint(tx: number, tz: number): Vec3 {
  const n = tangentToNormal(tx, tz);
  const r = drawnGroundRadius(n, landWorldOfTangent(tx));
  return [n[0] * r, n[1] * r, n[2] * r];
}

/**
 * Column-major transform of a panel in the frame of its world: x runs along the fence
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

/**
 * The side of land for sale where its For Sale sign stands: the outer side
 * nearest the village that nothing is built across, so it is the same for everyone.
 */
export function saleSignEdge(
  blocks: ReadonlyArray<{ cx: number; cz: number }>, builds: ReadonlyArray<BuildFootprint> = [],
): FenceEdge {
  const inside = new Set(blocks.map((b) => `${b.cx}:${b.cz}`));
  const edges = blocks.flatMap(({ cx, cz }) => SIDES
    .filter(([ox, oz]) => !inside.has(`${cx + ox}:${cz + oz}`))
    .map(([ox, oz]): FenceEdge => ({ key: `${cx}:${cz}:${ox}:${oz}`, ownerId: '', cx, cz, ox, oz, open: false, gate: false })));
  const clear = edges.filter((e) => !edgeBlocked(e, builds));
  const home = landWorldHome(landWorldOfBlock(blocks[0].cx));
  return closest(clear.length > 0 ? clear : edges, (m) => chordMetres(tangentDirection(m.tx, m.tz), home));
}

/** The ground a build covers: a rectangle turned to the way it faces, on the land grid. */
export interface BuildFootprint {
  tx: number;
  tz: number;
  /** Unit direction of its width along the grid's right / forward axes. */
  ux: number;
  uz: number;
  halfWidth: number;
  halfDepth: number;
  /** Where it stands and which way its width runs, in its world's frame: for a build beside a join of the grid. */
  at?: { n: Vec3; width: Vec3 };
}

/** Unit direction of `w` along the right / forward axes of a face. */
function onFaceAxes(w: Vec3, face: number): { ux: number; uz: number } {
  const f = landFaces()[face];
  const ux = w[0] * f.right[0] + w[1] * f.right[1] + w[2] * f.right[2];
  const uz = w[0] * f.forward[0] + w[1] * f.forward[1] + w[2] * f.forward[2];
  const l = Math.hypot(ux, uz) || 1;
  return { ux: ux / l, uz: uz / l };
}

/**
 * Footprint of a placement, or null when it can't be placed on the grid.
 * Its axes match the drawn block: right = up × forward, then turned by yaw.
 */
export function placementFootprint(
  p: { localNormal?: Vec3; localForward?: Vec3; yaw: number; world?: LandWorldId },
  size: { width: number; depth: number },
): BuildFootprint | null {
  if (!p.localNormal || !p.localForward) return null;
  const at = normalToTangent(p.localNormal, p.world);
  const n = p.localNormal, f = p.localForward;
  const right: Vec3 = [n[1] * f[2] - n[2] * f[1], n[2] * f[0] - n[0] * f[2], n[0] * f[1] - n[1] * f[0]];
  const c = Math.cos(p.yaw || 0), s = Math.sin(p.yaw || 0);
  const w: Vec3 = [right[0] * c - f[0] * s, right[1] * c - f[1] * s, right[2] * c - f[2] * s];
  return {
    ...at, ...onFaceAxes(w, landFaceOfTangent(at.tx)),
    halfWidth: size.width / 2, halfDepth: size.depth / 2, at: { n, width: w },
  };
}

/** Does something built here reach this side, so a panel would run through it? */
export function edgeBlocked(e: FenceEdge, builds: ReadonlyArray<BuildFootprint>): boolean {
  const m = edgeMid(e);
  // Stop short of the corners, so a wall on the next side only removes its own panel.
  const half = PLOT_CELL / 2 - 0.25;
  const dx = e.oz ? half : 0;
  const dz = e.ox ? half : 0;
  const face = landFaceOfTangent((e.cx + 0.5) * PLOT_CELL);
  const beside = tangentDirection(m.tx, m.tz);
  const world = landWorldOfBlock(e.cx);
  return builds.some((build) => {
    if (landWorldOfTangent(build.tx) !== world) return false;
    let b = build;
    if (b.at && landFaceOfTangent(b.tx) !== face) {
      // Standing across a join: measure it on this side's face when it is near.
      if (chordMetres(beside, b.at.n, world) > PLOT_CELL + Math.hypot(b.halfWidth, b.halfDepth)) return false;
      b = { ...b, ...tangentOnFace(b.at.n, face), ...onFaceAxes(b.at.width, face) };
    }
    // The panel's line in the build's own axes, clipped against its rectangle.
    const px = m.tx - e.ox * FENCE_INSET_M - b.tx;
    const pz = m.tz - e.oz * FENCE_INSET_M - b.tz;
    let from = -1, to = 1;
    for (const [at, step, reach] of [
      [px * b.ux + pz * b.uz, dx * b.ux + dz * b.uz, b.halfWidth + FENCE_CLEARANCE_M],
      [pz * b.ux - px * b.uz, dz * b.ux - dx * b.uz, b.halfDepth + FENCE_CLEARANCE_M],
    ]) {
      if (Math.abs(step) < 1e-9) {
        if (Math.abs(at) > reach) return false;
        continue;
      }
      const a = (-reach - at) / step, c = (reach - at) / step;
      from = Math.max(from, Math.min(a, c));
      to = Math.min(to, Math.max(a, c));
    }
    return from <= to;
  });
}
