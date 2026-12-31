/**
 * emberCrops — what grows in the fields of Ember's Brew, and the yellow
 * bricks of the way to the throne: rows of the same few shapes, so each kind
 * is drawn as one instanced mesh (`components/brain/EmberCropLayer.tsx`).
 * How the plants grow and are picked is in `cropGrowth.ts`; a `blueberry` is
 * the fruit on one `bush`. The spots are worked out from the plan's own fields and are the same for
 * everyone; nothing is sent or stored.
 */
import { hash01 } from '../npc/npcIdentity';
import { EMBER_PROPS, EMBER_SCARECROW, EMBER_TRACES, planMetres, traceLine } from './emberIslePlan';

export type CropKind = 'corn' | 'wheat' | 'pumpkin' | 'tobacco' | 'tuft' | 'bush' | 'blueberry' | 'brick';
/** Metres right and north of the island's middle, how far it is turned (radians), and its size. */
export interface Crop { x: number; z: number; turn: number; size: number }

const trace = (id: string) => EMBER_TRACES.find((t) => t.id === id)!;

type Corner = readonly [right: number, north: number];
/** Rows across a rectangle between two corners (m), `row` metres apart with a plant each `step`, a little out of line. */
function rows(name: string, [ax, bz]: Corner, [bx, az]: Corner, row: number, step: number, stray: number): Crop[] {
  const out: Crop[] = [];
  for (let x = ax, i = 0; x <= bx; x += row, i++) for (let z = az, j = 0; z <= bz; z += step, j++) {
    const h = (k: string) => hash01(`${name}:${i}:${j}:${k}`);
    out.push({ x: x + (h('x') - 0.5) * stray, z: z + (h('z') - 0.5) * stray, turn: h('t') * Math.PI * 2, size: 0.85 + h('s') * 0.3 });
  }
  return out;
}

/** The corners of a field, drawn in by `m` metres. */
function inner(id: string, m: number): [Corner, Corner] {
  const [a, , c] = trace(id).points.map(planMetres);
  return [[a[0] + m, a[1] - m], [c[0] - m, c[1] + m]];
}

/** Clear of a trace's middle by `m` metres. */
function offTrace(id: string, m: number): (c: Crop) => boolean {
  const line = traceLine(trace(id), 1);
  return (c) => line.every(([x, z]) => Math.hypot(c.x - x, c.z - z) > m);
}

function bricks(): Crop[] {
  const line = traceLine(trace('yellow-bricks'), 0.3);
  return line.slice(0, -1).flatMap(([x, z], i) => {
    const [dx, dz] = [line[i + 1][0] - x, line[i + 1][1] - z];
    const l = Math.hypot(dx, dz) || 1;
    // Every other course is shifted by half a brick.
    return [-1.5, -0.5, 0.5, 1.5].map((k): Crop => {
      const side = (k + (i % 2 ? 0.25 : -0.25)) * 0.54;
      return { x: x + (dz / l) * side, z: z - (dx / l) * side, turn: Math.atan2(dx, dz), size: 1 };
    });
  });
}

let made: Readonly<Record<CropKind, readonly Crop[]>> | null = null;
export function emberCrops(): Readonly<Record<CropKind, readonly Crop[]>> {
  if (made) return made;
  const [c0, c1] = inner('corn-field', 0.8), [p0, p1] = inner('pumpkin-field', 1.6), [t0, t1] = inner('tobacco-field', 0.8);
  // The way to the cabin goes through the middle: corn on the left of it, wheat on the right.
  const aisle = offTrace('cabin-path', 1.3), middle = planMetres([188, 825])[0];
  const trail = traceLine(trace('sons-trail'), 1.1);
  // Pumpkins leave room round whatever stands among them.
  const stands = [...EMBER_PROPS.map((p) => ({ at: planMetres(p.at), m: p.clearM + 0.4 })), { at: planMetres(EMBER_SCARECROW.at), m: 1.6 }];
  const roomy = (c: Crop) => stands.every(({ at, m }) => Math.hypot(c.x - at[0], c.z - at[1]) > m);
  const bushes = [...EMBER_PROPS.filter((p) => p.kind === 'blueberry').map((p): Crop => {
    const [x, z] = planMetres(p.at);
    return { x, z, turn: p.turn ?? 0, size: 1 };
  }), ...rows('blueberry', ...inner('blueberry-field', 0.8), 1.9, 1.3, 0.3).map((c) => ({ ...c, size: c.size * 1.3 }))];
  return made = {
    corn: rows('corn', c0, [middle, c1[1]], 1.7, 1, 0.3).filter(aisle),
    wheat: rows('wheat', [middle, c0[1]], c1, 1.05, 1, 0.4).filter(aisle),
    pumpkin: [...rows('pumpkin', p0, p1, 2.7, 2.4, 1.1), ...rows('road-pumpkin', ...inner('road-pumpkins', 1), 2.7, 2.4, 0.8)].filter(roomy),
    tobacco: rows('tobacco', t0, t1, 1.3, 0.95, 0.15),
    // The overgrown trail: thick grass along both its sides.
    tuft: trail.flatMap(([x, z], i) => [-1, 1].map((s): Crop => {
      const [bx, bz] = trail[Math.min(trail.length - 1, i + 1)], [ax, az] = trail[Math.max(0, i - 1)];
      const l = Math.hypot(bx - ax, bz - az) || 1, off = s * (0.95 + hash01(`tuft:${i}:${s}`) * 0.7);
      return { x: x + ((bz - az) / l) * off, z: z - ((bx - ax) / l) * off, turn: i * 2.4 + s, size: 0.7 + hash01(`tuft:s${i}:${s}`) * 0.6 };
    })),
    bush: bushes,
    blueberry: bushes,
    brick: bricks(),
  };
}
