import { describe, expect, it } from 'vitest';
import { earthLocalToWorld, EARTH_RADIUS, GAME_DAY_SECONDS, getEarthPoseAt, type Vec3 } from '../earth';
import { dragonHabitat, DRAGON_GENESIS_S, DRAGON_ROOST_TOP_M } from '../dragons';
import { getHens } from '../land/chickens';
import { groundElevationAt, seaFloorAt } from '../groundHeight';
import { sampleBaseContinents, COAST_VALUE } from '../surfaceProfile';
import { sampleSurfaceClass } from '../surfaceClass';
import { sampleMapSurface } from '../mapSurface';
import { getMapLandmarks } from '../mapLandmarks';
import { skyCadenceAt } from '../skyCadence';
import { EMBER_ISLE_CENTRE, EMBER_ISLE_LANDS, isPolarIce } from '../emberIsle/emberIsleSite';
import { emberBankAt } from '../emberIsle/emberWater';
import {
  PLACE_METRES_PER_UNIT, planPoint, SPREAD, bridgeAxis, bridgeRiseAt, EMBER_BRIDGES, EMBER_ISLE_NORTH, EMBER_PLACES, EMBER_MUSHROOMS, EMBER_PROPS, EMBER_TRACES, emberIsleNormal, onEmberTrace, planMetres, planNormal, traceLine,
} from '../emberIsle/emberIslePlan';

const arcM = (a: Vec3, b: Vec3) => Math.acos(Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]))) * EARTH_RADIUS;
/** Every 5 degrees round the island, `m` metres from its middle. */
const round = (m: number) => Array.from({ length: 72 }, (_, i) => {
  const a = (i * Math.PI) / 36;
  return emberIsleNormal(Math.cos(a) * m, Math.sin(a) * m);
});

describe("Ember's Brew island", () => {
  /** How high the Sun stands for someone in the middle of the island, every 2 minutes through one game day. */
  const skies = () => Array.from({ length: Math.ceil(GAME_DAY_SECONDS / 120) }, (_, i) => {
    const pose = getEarthPoseAt(DRAGON_GENESIS_S + i * 120);
    return skyCadenceAt(earthLocalToWorld(EMBER_ISLE_CENTRE.map((v) => v * (EARTH_RADIUS + 8)) as Vec3, pose), pose);
  });

  it('has a day and a night, so the Sun rises on it', () => {
    const h = skies();
    // Low, golden daylight at noon, so near the pole, and a dark night to rise from.
    expect(Math.max(...h.map((s) => s.daylight))).toBeGreaterThan(0.65);
    expect(Math.min(...h.map((s) => s.solarElevation))).toBeLessThan(-0.2);
    expect(h.filter((s) => s.solarElevation > 0).length / h.length).toBeGreaterThan(0.15);
  });

  it("has every place well out of the dragons' reach, though the land runs on to their mountain", () => {
    for (const p of EMBER_PLACES) expect(arcM(planNormal(p.at), dragonHabitat()), p.id).toBeGreaterThan(450);
  });

  it("has the dragons' mountain at its far south, with dry land all the way there", () => {
    // Straight from the village to the pole, and nothing but sea beyond it.
    const south = arcM(EMBER_ISLE_CENTRE, dragonHabitat());
    for (let m = 0; m <= south; m += 10) expect(groundElevationAt(emberIsleNormal(0, m)), `${m} m`).toBeGreaterThan(0.5);
    for (let m = south + 290; m <= south + 700; m += 10) expect(groundElevationAt(emberIsleNormal(0, m)), `${m} m`).toBeLessThan(0);
    expect(seaFloorAt(emberIsleNormal(0, south - 5))).toBeCloseTo(DRAGON_ROOST_TOP_M, 0);
    expect(groundElevationAt(emberIsleNormal(0, south - 90))).toBeGreaterThan(50);
    expect(groundElevationAt(emberIsleNormal(0, south - 90))).toBeLessThan(DRAGON_ROOST_TOP_M - 20);
  });

  it('lays the golden path from the gate to the bare rock under the throne, no steeper than a walker can climb', () => {
    const line = traceLine(EMBER_TRACES.find((t) => t.id === 'golden-path')!);
    expect(Math.hypot(line[0][0] - planMetres([936, 78])[0], line[0][1] - planMetres([936, 78])[1])).toBeLessThan(1);
    const end = arcM(emberIsleNormal(...line[line.length - 1]), dragonHabitat());
    expect(end).toBeGreaterThan(104);
    expect(end).toBeLessThan(135);
    for (let i = 1; i < line.length; i++) {
      const run = Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]);
      expect(Math.abs(groundElevationAt(emberIsleNormal(...line[i])) - groundElevationAt(emberIsleNormal(...line[i - 1]))) / run).toBeLessThan(0.6);
    }
  });

  it('is a continent of its own: sea between it and every other land but the mountain', () => {
    // Everything that can be walked to from the bar, on squares of 10 m.
    const S = 10, seen = new Set<string>(), queue: [number, number][] = [[0, 0]];
    let village = 0;
    while (queue.length) {
      const [i, j] = queue.pop()!, key = `${i},${j}`;
      if (seen.has(key) || groundElevationAt(emberIsleNormal(i * S, j * S)) <= 0) continue;
      seen.add(key);
      if (j * S < 800) village += S * S;
      queue.push([i + 1, j], [i - 1, j], [i, j + 1], [i, j - 1]);
    }
    const all = [...seen].map((k) => k.split(',').map((v) => +v * S));
    // Measured on the way to the mountain's foot: fourteen times the 87,900 m² it had at first.
    expect(village / 87_900).toBeGreaterThan(13);
    expect(village / 87_900).toBeLessThan(16);
    // It ends on the far side of the mountain, and nowhere else reaches as far south.
    expect(Math.min(...all.map((p) => p[1]))).toBeGreaterThan(-560);
    expect(Math.max(...all.map((p) => p[1]))).toBeLessThan(1500);
    for (const l of EMBER_ISLE_LANDS) expect(sampleBaseContinents(l.center)).toBeLessThan(COAST_VALUE);
  });

  it('lies on the land as the map from the book does: evenly, coast to coast, from the far shore to the gate', () => {
    // Each place's middle, by the map's own scale each way.
    for (const [x, y] of SPREAD) {
      const [right, north] = planMetres([x, y]), [r0, n0] = planMetres([560, 700]);
      expect(right - r0).toBeCloseTo((x - 560) * 0.88, 3);
      expect(north - n0).toBeCloseTo((700 - y) * 1.15, 3);
    }
    const at = EMBER_PLACES.map((p) => planMetres(p.at)), [xs, zs] = [at.map((p) => p[0]), at.map((p) => p[1])];
    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(780);
    expect(Math.max(...zs) - Math.min(...zs)).toBeGreaterThan(850);
  });

  it('keeps every place the size it was built to, and no two places run into each other', () => {
    const m = (p: readonly [number, number]) => planMetres(p);
    for (const [x, y, a, b] of SPREAD) {
      const [l, r, u, d] = [m([x - a, y]), m([x + a, y]), m([x, y - b]), m([x, y + b])];
      expect(r[0] - l[0], `${x},${y}`).toBeCloseTo(2 * a * PLACE_METRES_PER_UNIT, 3);
      expect(u[1] - d[1], `${x},${y}`).toBeCloseTo(2 * b * PLACE_METRES_PER_UNIT, 3);
    }
    for (let x = 40; x <= 1140; x += 13) for (let y = 20; y <= 940; y += 13) {
      expect(SPREAD.filter(([u, v, a, b]) => Math.hypot((x - u) / a, (y - v) / b) < 1).length).toBeLessThan(2);
      const back = planPoint(planMetres([x, y]));
      expect(Math.hypot(back[0] - x, back[1] - y), `${x},${y}`).toBeLessThan(1e-4);
    }
  });

  it('has wild flocks of its own, clear of the houses, roads, crops and water', () => {
    const wild = getHens().filter((h) => h.flock !== 'ember-farm' && EMBER_ISLE_LANDS.some((l) => arcM(l.center, h.nest) < l.radiusM));
    expect(new Set(wild.map((h) => h.flock)).size).toBeGreaterThan(1);
    for (const h of wild) expect(onEmberTrace(h.nest, 5), h.id).toBe(false);
  });

  it('is green ground, not polar ice', () => {
    for (const l of EMBER_ISLE_LANDS) for (let m = 0; m <= 420; m += 20) for (const n of round(m)) {
      if (arcM(l.center, n) < l.radiusM) expect(sampleSurfaceClass(n)).not.toBe('ice');
    }
    expect(sampleMapSurface(EMBER_ISLE_CENTRE)).toBe('land');
    // The mountain keeps its snow, and so does the pole's other side.
    expect(isPolarIce(dragonHabitat())).toBe(true);
    expect(isPolarIce(emberIsleNormal(0, 1400))).toBe(true);
    expect(isPolarIce([0, 1, 0])).toBe(true);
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

  it('stands everything on dry land, each by one of the named places, the main road or a crossing', () => {
    const ways = EMBER_TRACES.filter((t) => t.kind === 'road' || t.kind === 'path').map((t) => traceLine(t, 0.5));
    const mainRoad = traceLine(EMBER_TRACES.find((t) => t.id === 'main-road')!, 0.5);
    for (const p of EMBER_PROPS) {
      const n = planNormal(p.at);
      expect(emberBankAt(n), p.id).toBeGreaterThan(0.8);
      if (p.kind === 'mailbox') {
        // On the verge of the main road, its door to the road, where the postman passes (bobdub, 2 January 2027).
        const [x, z] = planMetres(p.at), off = (w: readonly number[]) => Math.hypot(w[0] - x, w[1] - z);
        const road = mainRoad.reduce((a, b) => (off(b) < off(a) ? b : a));
        expect(off(road), p.id).toBeGreaterThan(2.3);
        expect(off(road), p.id).toBeLessThan(4);
        expect(Math.sign(road[1] - z), p.id).toBe(p.turn ? 1 : -1);
        continue;
      }
      if (p.kind === 'signpost') {
        const [x, z] = planMetres(p.at), off = Math.min(...ways.flat().map((w) => Math.hypot(w[0] - x, w[1] - z)));
        expect(off, p.id).toBeGreaterThan(1.3);
        expect(off, p.id).toBeLessThan(4.5);
        continue;
      }
      expect(Math.min(...EMBER_PLACES.map((s) => arcM(planNormal(s.at), n))), p.id).toBeLessThan(p.id === 'plug' ? 60 : 12); // the plug: in the middle of the lake
    }
    for (const at of EMBER_MUSHROOMS) {
      const [x, z] = planMetres(at);
      expect(emberBankAt(planNormal(at))).toBeGreaterThan(0.8);
      expect(Math.min(...ways.flat().map((w) => Math.hypot(w[0] - x, w[1] - z)))).toBeLessThan(9); // each marks where a path goes off
    }
  });

  it("keeps the gateway and its tablet out of the dragons' reach, which ends 400 m from the pole", () => {
    for (const p of EMBER_PROPS) expect(arcM(planNormal(p.at), dragonHabitat()), p.id).toBeGreaterThan(450);
  });

  it('runs every river that leaves the island down to the sea', () => {
    for (const id of ['frog-stream', 'bar-stream', 'lake-stream']) {
      const line = traceLine(EMBER_TRACES.find((t) => t.id === id)!);
      expect(emberBankAt(emberIsleNormal(...line[0])), id).toBeGreaterThan(1);
      expect(groundElevationAt(emberIsleNormal(...line[line.length - 1])), id).toBeLessThan(-0.5);
    }
  });

  it('has bridges that meet the ground at both ends, with room under the first for the troll', () => {
    for (const b of EMBER_BRIDGES) {
      const [x, z] = planMetres(b.at);
      const [ax, az] = bridgeAxis(b);
      expect(bridgeRiseAt(b, emberIsleNormal(x, z))).toBeCloseTo(b.crownM, 3);
      for (const s of [-1, 1]) expect(bridgeRiseAt(b, emberIsleNormal(x + ax * s * (b.halfM - 0.01), z + az * s * (b.halfM - 0.01)))).toBeLessThan(0.1);
      expect(bridgeRiseAt(b, emberIsleNormal(x - az * b.widthM, z + ax * b.widthM))).toBeNull();
    }
    expect(EMBER_BRIDGES[0].crownM).toBeGreaterThan(2.4);
  });

  it('gives Farmer Bill a flock by his house', () => {
    const flock = getHens().filter((h) => h.flock === 'ember-farm');
    expect(flock.length).toBeGreaterThan(2);
    const farm = planNormal(EMBER_PLACES.find((p) => p.id === 'farm')!.at);
    for (const h of flock) expect(arcM(h.home, farm)).toBeLessThan(35);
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
