/**
 * emberSolids — what a walker meets out of doors on the island of Ember's
 * Brew: tree trunks, stumps, the well, stalls, gravestones and fences. Each
 * is a line on the ground with a thickness round it (a post is a line of no
 * length), in metres right and north of the island's middle.
 */
import type { Vec3 } from '../earth';
import { groundElevationAt } from '../groundHeight';
import type { DeckSurface } from '../sea/deckSupport';
import { EMBER_FENCES, EMBER_PROPS, emberIsleNormal, emberMetres, planMetres, type EmberPropKind } from './emberIslePlan';

/** From `x0` to `x1` along the thing's own width, `z` out in front of it, `r` thick each way and `h` high. */
interface Shape { x0: number; x1: number; z: number; r: number; h: number }
const post = (r: number, h: number): Shape[] => [{ x0: 0, x1: 0, z: 0, r, h }];

export const EMBER_SHAPES: Partial<Record<EmberPropKind, readonly Shape[]>> = {
  grave: [{ x0: -0.4, x1: 0.4, z: 0, r: 0.12, h: 1.1 }], bigTree: post(1.1, 6), fruitTree: post(1, 6), ropeTree: post(0.5, 4), hatchStump: post(0.6, 0.65), stump: post(0.5, 0.6),
  well: post(1, 1), choppedTree: [...post(0.65, 0.9), { x0: 1.4, x1: 5.2, z: 0.6, r: 0.4, h: 0.75 }], still: [...post(0.75, 2), { x0: 1.5, x1: 1.5, z: 0.1, r: 0.35, h: 1 }],
  cow: [{ x0: 0, x1: 0, z: 0.5, r: 0.45, h: 1.4 }, { x0: 0, x1: 0, z: -0.5, r: 0.45, h: 1.4 }], wolf: post(0.3, 0.8), troll: post(0.7, 2), hive: [{ x0: -1.1, x1: 1.1, z: 0, r: 0.4, h: 1.3 }],
  tradingStand: [{ x0: -1.5, x1: 1.5, z: 0.9, r: 0.4, h: 1 }], fishingStand: [{ x0: -1.5, x1: 1.5, z: 0.9, r: 0.4, h: 1 }, { x0: -1.6, x1: 1.6, z: -1.1, r: 0.1, h: 1.9 }],
  tablet: [{ x0: -1.3, x1: 1.3, z: 0, r: 0.35, h: 3 }], gateway: [{ x0: -2.3, x1: -2.3, z: 0, r: 0.5, h: 4 }, { x0: 2.3, x1: 2.3, z: 0, r: 0.5, h: 4 }],
  farmGate: [{ x0: -2, x1: -2, z: 0, r: 0.15, h: 1.5 }, { x0: 2, x1: 2, z: 0, r: 0.15, h: 1.5 }], iceRose: post(0.5, 1.2), frog: post(0.45, 0.6), toad: post(0.45, 0.6),
};

export interface Solid { ax: number; az: number; bx: number; bz: number; r: number; h: number }

let solids: readonly Solid[] | null = null;
export function emberSolids(): readonly Solid[] {
  if (solids) return solids;
  const out: Solid[] = [];
  for (const p of EMBER_PROPS) {
    const [x, z] = planMetres(p.at), turn = p.turn ?? 0;
    // Its own right and front, on the plan: facing down it before it is turned.
    const [c, s] = [Math.cos(turn), Math.sin(turn)];
    const at = (r: number, f: number): [number, number] => [x + r * c + f * s, z + r * s - f * c];
    for (const q of EMBER_SHAPES[p.kind] ?? []) {
      const [a, b] = [at(q.x0, q.z), at(q.x1, q.z)];
      out.push({ ax: a[0], az: a[1], bx: b[0], bz: b[1], r: q.r, h: q.h });
    }
  }
  for (const f of EMBER_FENCES) {
    const p = f.points.map(planMetres);
    for (let i = 1; i < p.length; i++) out.push({ ax: p[i - 1][0], az: p[i - 1][1], bx: p[i][0], bz: p[i][1], r: 0.1, h: 1.1 });
  }
  return solids = out;
}

/** Everything solid out of doors, as walls for the physics. */
export function emberSolidDeck(): DeckSurface {
  return {
    id: 'ember-isle:solids',
    elevationAt: () => null,
    confine(n: Vec3, feet, radius) {
      const m = emberMetres(n);
      if (!m) return null;
      let [x, z] = m, moved = false, up: number | null = null;
      for (const s of emberSolids()) {
        const [dx, dz] = [s.bx - s.ax, s.bz - s.az];
        const l2 = dx * dx + dz * dz;
        const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - s.ax) * dx + (z - s.az) * dz) / l2)) : 0;
        let [ox, oz] = [x - s.ax - dx * t, z - s.az - dz * t];
        const away = Math.hypot(ox, oz), reach = s.r + radius;
        if (away >= reach) continue;
        up ??= feet - groundElevationAt(n);
        if (up > s.h - 0.05) continue;
        if (away < 1e-6) { [ox, oz] = l2 > 0 ? [-dz / Math.sqrt(l2), dx / Math.sqrt(l2)] : [1, 0]; x += ox * reach; z += oz * reach; } else { x += ox * (reach / away - 1); z += oz * (reach / away - 1); }
        moved = true;
      }
      return moved ? emberIsleNormal(x, z) : null;
    },
  };
}
