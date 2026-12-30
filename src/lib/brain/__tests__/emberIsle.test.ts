import { describe, expect, it } from 'vitest';
import { EARTH_RADIUS, type Vec3 } from '../earth';
import { dragonFlightAt, dragonHabitat, dragonLivesAt, DRAGON_GENESIS_S } from '../dragons';
import { groundElevationAt } from '../groundHeight';
import { sampleBaseContinents, COAST_VALUE } from '../surfaceProfile';
import { sampleSurfaceClass } from '../surfaceClass';
import { sampleMapSurface } from '../mapSurface';
import { getMapLandmarks } from '../mapLandmarks';
import { isPolarIce } from '../polarIce';
import { EMBER_ISLE_CENTRE, EMBER_ISLE_RADIUS_M, EMBER_THAW_OUTER_M } from '../emberIsle/emberIsleSite';
import {
  EMBER_ISLE_NORTH, EMBER_PLACES, EMBER_TRACES, emberIsleNormal, onEmberTrace, planMetres, planNormal, traceLine,
} from '../emberIsle/emberIslePlan';

const arcM = (a: Vec3, b: Vec3) => Math.acos(Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]))) * EARTH_RADIUS;
/** Every 5 degrees round the island, `m` metres from its middle. */
const round = (m: number) => Array.from({ length: 72 }, (_, i) => {
  const a = (i * Math.PI) / 36;
  return emberIsleNormal(Math.cos(a) * m, Math.sin(a) * m);
});

describe("Ember's Brew island", () => {
  it('stands by the dragons\' roost, its shore out of reach of their patrol', () => {
    const pole = dragonHabitat();
    expect(arcM(EMBER_ISLE_CENTRE, pole)).toBeCloseTo(450, 3);
    const flights = dragonLivesAt(DRAGON_GENESIS_S).map((l) => dragonFlightAt(l, DRAGON_GENESIS_S));
    const patrol = Math.max(...flights.map((f) => Math.hypot(f.x, f.z)));
    let nearest = Infinity;
    for (let m = 100; m <= 300; m += 5) for (const n of round(m)) if (groundElevationAt(n) > 0) nearest = Math.min(nearest, arcM(n, pole));
    // Their buffet reaches 22 m round the ground below them.
    expect(nearest).toBeGreaterThan(patrol + 22);
  });

  it('is an island of its own: sea all round, no natural land near', () => {
    for (const n of round(260)) expect(groundElevationAt(n)).toBeLessThan(-1);
    for (let m = 0; m <= 400; m += 20) for (const n of round(m)) expect(sampleBaseContinents(n)).toBeLessThan(COAST_VALUE);
  });

  it('is green ground, not polar ice, and the ice is whole beyond it', () => {
    expect(isPolarIce(EMBER_ISLE_CENTRE)).toBe(false);
    expect(['ice', 'ocean']).not.toContain(sampleSurfaceClass(EMBER_ISLE_CENTRE));
    expect(sampleMapSurface(EMBER_ISLE_CENTRE)).toBe('land');
    for (const n of round(EMBER_ISLE_RADIUS_M * 1.2)) expect(isPolarIce(n)).toBe(false);
    for (const n of round(EMBER_THAW_OUTER_M + 1)) expect(isPolarIce(n)).toBe(Math.abs(n[1]) >= 0.92);
    expect(isPolarIce(dragonHabitat())).toBe(true);
  });

  it('lays the plan with its top towards the dragons and its right hand unmirrored', () => {
    const north = planNormal([560, 100]);
    expect(arcM(north, dragonHabitat())).toBeLessThan(arcM(EMBER_ISLE_CENTRE, dragonHabitat()) - 80);
    // Seen from above, right is north × up.
    const e = planNormal([900, 480]);
    const [f, u] = [EMBER_ISLE_NORTH, EMBER_ISLE_CENTRE];
    const right = [f[1] * u[2] - f[2] * u[1], f[2] * u[0] - f[0] * u[2], f[0] * u[1] - f[1] * u[0]];
    expect(e[0] * right[0] + e[1] * right[1] + e[2] * right[2]).toBeGreaterThan(0);
  });

  it('keeps every signpost, road and building on dry land', () => {
    for (const p of EMBER_PLACES) expect(groundElevationAt(planNormal(p.at)), p.id).toBeGreaterThan(1);
    for (const t of EMBER_TRACES) {
      if (t.kind === 'water') continue; // Streams run down to the sea.
      for (const [x, z] of traceLine(t)) expect(groundElevationAt(emberIsleNormal(x, z)), t.id).toBeGreaterThan(0.5);
    }
  });

  it('gives each place one signpost, apart from the next', () => {
    expect(new Set(EMBER_PLACES.map((p) => p.id)).size).toBe(EMBER_PLACES.length);
    for (const a of EMBER_PLACES) for (const b of EMBER_PLACES) {
      if (a !== b) expect(arcM(planNormal(a.at), planNormal(b.at)), `${a.id} ${b.id}`).toBeGreaterThan(5);
    }
  });

  it('keeps growth off the roads and signposts, and nowhere else', () => {
    for (const p of EMBER_PLACES) expect(onEmberTrace(planNormal(p.at), 0.3)).toBe(true);
    for (const t of EMBER_TRACES) for (const [x, z] of traceLine(t)) expect(onEmberTrace(emberIsleNormal(x, z), 0)).toBe(true);
    const [x, z] = planMetres([600, 720]);
    expect(onEmberTrace(emberIsleNormal(x, z), 2)).toBe(false);
    expect(onEmberTrace([0, 1, 0], 2)).toBe(false);
    expect(onEmberTrace(dragonHabitat(), 2)).toBe(false);
  });

  it('is one pin on the map', () => {
    const pins = getMapLandmarks().filter((l) => l.kind === 'emberIsle');
    expect(pins).toHaveLength(1);
    expect(pins[0]).toMatchObject({ label: "Ember's Brew", n: EMBER_ISLE_CENTRE });
  });
});
