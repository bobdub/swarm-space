import { describe, expect, it } from 'vitest';
import { EARTH_RADIUS } from '../earth';
import { EMBER_BRIDGES, EMBER_FENCES, EMBER_PROPS, EMBER_SHIP, EMBER_TRACES, bridgeAxis, bridgeRiseAt, emberIsleNormal, fenceLine, planMetres, planNormal, traceLine } from '../emberIsle/emberIslePlan';
import { EMBER_DRY, EMBER_GRID, STEP_M, emberBankAt, emberLevelMap, emberWater, emberWaterDepthAt, emberWaterGroundAt, emberWaterLevelAt } from '../emberIsle/emberWater';
import { emberCrops } from '../emberIsle/emberCrops';
import { BOARD_NUDGE, GRAVE_FACE, GROUND_NUDGE } from '@/components/brain/emberIsleProps';
import { SHIP, emberBoatDecks, shipHalfBeam } from '../emberIsle/emberBoats';
import { emberSolidDeck } from '../emberIsle/emberSolids';
import { emberHouseSites } from '../emberIsle/emberHouses';
import { siteToNormal } from '../../world/structureFrame';
import { groundElevationAt, isSwimmingAt } from '../groundHeight';
import { waterLevelAt } from '../waterLevel';
import { TIDE_MAX_M, TIDE_MIN_M } from '../sea/seaSurface';

const rivers = EMBER_TRACES.filter((t) => t.kind === 'water' && !t.closed);

describe("the water of Ember's Brew", () => {
  it('runs downhill all the way to the sea, and never over its banks', () => {
    for (const t of rivers) {
      let last = Infinity, reached = false;
      for (const [x, z] of traceLine(t, 1)) {
        const n = emberIsleNormal(x, z), level = emberWaterLevelAt(n);
        if (level === null || level < TIDE_MIN_M) { reached = true; break; }
        expect(level, t.id).toBeLessThan(last + 0.02);
        expect(level, t.id).toBeLessThan(emberBankAt(n) - 0.1);
        last = level;
      }
      expect(reached, t.id).toBe(true);
    }
    const w = emberWater();
    // At a bank's top the ground is dry and joins the meadow.
    w.weight.forEach((k, i) => { if (k === 0) expect(w.ground[i]).toBeCloseTo(w.baked[i], 5); });
    let spilt = 0;
    w.weight.forEach((k, i) => { if (k === 0 && w.baked[i] > TIDE_MAX_M && w.baked[i] < w.level[i]) spilt++; });
    expect(spilt).toBe(0);
  });

  it('can be waded in the rivers and swum in the lake and by the ship', () => {
    for (const p of [[840, 478], EMBER_SHIP] as const) {
      const n = planNormal(p);
      expect(isSwimmingAt(n), String(p)).toBe(true);
      expect(waterLevelAt(n)).toBe(emberWaterLevelAt(n));
    }
    const ford = planNormal([610, 304]);
    expect(emberWaterDepthAt(ford)).toBeGreaterThan(0.5);
    expect(isSwimmingAt(ford)).toBe(false);
    expect(emberWaterGroundAt(planNormal([605, 392]))).toBeNull();
  });

  it('comes out of the cave behind the troll, and is nowhere above it', () => {
    expect(emberWaterDepthAt(planNormal([285, 633]))).toBeGreaterThan(0.5);
    for (const y of [600, 570, 540, 500]) expect(emberWaterDepthAt(planNormal([285, y]))).toBe(0);
  });

  it('leaves the bridges standing over it and every house on dry ground', () => {
    for (const b of EMBER_BRIDGES) {
      const [x, z] = planMetres(b.at), [ax, az] = bridgeAxis(b), n = emberIsleNormal(x, z);
      expect(emberBankAt(n) + bridgeRiseAt(b, n)! - waterLevelAt(n), b.id).toBeGreaterThan(1);
      for (const s of [-1, 1]) expect(emberWaterGroundAt(emberIsleNormal(x + ax * s * b.halfM, z + az * s * b.halfM)), b.id).toBeNull();
    }
    for (const { house, frame } of emberHouseSites()) for (const u of [-1, 0, 1]) for (const v of [-1, 0, 1]) {
      expect(emberWaterGroundAt(siteToNormal(frame, u * house.halfW, v * house.halfD)), house.id).toBeNull();
    }
    for (const t of EMBER_TRACES) if (t.kind === 'road' || t.kind === 'path') for (const [x, z] of traceLine(t, 1)) {
      const n = emberIsleNormal(x, z);
      if (!EMBER_BRIDGES.some((b) => bridgeRiseAt(b, n) !== null)) expect(groundElevationAt(n), t.id).toBeCloseTo(emberBankAt(n), 1);
    }
  });

  it('lets you walk from the bank up the gangplank and on to the wheel', () => {
    const deck = emberBoatDecks().find((d) => d.id.endsWith('ship'))!, walls = emberSolidDeck();
    const [x0, z0] = planMetres(EMBER_SHIP), turn = EMBER_PROPS.find((p) => p.id === 'ship')!.turn!;
    const [c, s] = [Math.cos(turn), Math.sin(turn)];
    const at = (x: number, z: number) => emberIsleNormal(x0 + x * c + z * s, z0 + x * s - z * c);
    const mid = (SHIP.plank.z0 + SHIP.plank.z1) / 2;
    const way: [number, number][] = [];
    for (let x = -8; x <= 0.9; x += 0.1) way.push([x, mid]);
    for (let z = mid; z >= -2; z -= 0.1) way.push([0.9, z]);
    let feet = groundElevationAt(at(...way[0]));
    for (const p of way) {
      const n = at(...p), next = Math.max(groundElevationAt(n), deck.elevationAt(n) ?? -Infinity);
      expect(Math.abs(next - feet), String(p)).toBeLessThan(0.4);
      feet = next;
      for (const w of [walls, deck]) expect(w.confine!(n, feet, 0.3), String(p)).toBeNull();
    }
    expect(feet).toBeGreaterThan(waterLevelAt(at(0, 0)) + 0.8);
    // Her rail keeps you aboard all the way round, but for the gangplank; over it you may jump.
    const metres = (a: readonly number[], b: readonly number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) * EARTH_RADIUS;
    for (let z = SHIP.stern; z <= SHIP.bow; z += 0.2) for (const k of [-1, 1]) {
      if (k < 0 && z >= SHIP.plank.z0 && z <= SHIP.plank.z1) continue;
      const edge = at(k * shipHalfBeam(z), z), stop = deck.confine!(edge, feet, 0.3);
      expect(stop, String(z)).not.toBeNull();
      expect(deck.elevationAt(stop!), String(z)).not.toBeNull();
      expect(metres(stop!, edge), String(z)).toBeGreaterThan(0.25);
      expect(deck.confine!(edge, feet + 0.6, 0.3)).toBeNull();
    }
    // She floats clear of both banks, with water under all of her.
    for (let z = SHIP.stern; z <= SHIP.bow; z += 0.5) for (const k of [-1, 1]) expect(emberWaterDepthAt(at(k * shipHalfBeam(z), z)), String(z)).toBeGreaterThan(0.4);
  });

  it('gives the shaders the level the swimmer reads', () => {
    const map = emberLevelMap(), { x, z, weight, level } = emberWater();
    let wet = 0;
    for (let i = 0; i < x.length; i += 97) {
      const at = (Math.round(z[i] / STEP_M) + (EMBER_GRID - 1) / 2) * EMBER_GRID + Math.round(x[i] / STEP_M) + (EMBER_GRID - 1) / 2;
      expect(map[at]).toBe(weight[i] > 0 ? level[i] : EMBER_DRY);
      const n = emberIsleNormal(x[i], z[i]);
      if (emberWaterDepthAt(n) > 0.3) { wet++; expect(map[at]).toBeCloseTo(emberWaterLevelAt(n)!, 0); }
    }
    expect(wet).toBeGreaterThan(20);
    expect(map[0]).toBe(EMBER_DRY);
  });

  it('keeps every fence, field and crop out of the water, and fences and pumpkins off the paths', () => {
    const cut = (x: number, z: number) => emberWaterGroundAt(emberIsleNormal(x, z)) !== null;
    const ways = EMBER_TRACES.filter((t) => t.kind === 'road' || t.kind === 'path').map((t) => ({ t, line: traceLine(t, 0.5) }));
    const way = (x: number, z: number) => ways.find(({ t, line }) => line.some((p) => Math.hypot(p[0] - x, p[1] - z) < t.widthM / 2 + 0.1))?.t.id;
    for (const f of EMBER_FENCES) for (const [x, z] of fenceLine(f.points)) {
      expect(cut(x, z), `${f.id} ${x},${z}`).toBe(false);
      expect(way(x, z), `${f.id} ${x},${z}`).toBeUndefined();
    }
    for (const t of EMBER_TRACES.filter((f) => f.kind === 'field')) {
      const [[x0, z1], , [x1, z0]] = t.points.map(planMetres);
      for (let x = x0; x <= x1; x += 0.8) for (let z = z0; z <= z1; z += 0.8) {
        expect(cut(x, z), `${t.id} ${x},${z}`).toBe(false);
        // Only the corn has a way through it, to the cabin.
        if (t.id !== 'corn-field') expect(way(x, z), `${t.id} ${x},${z}`).toBeUndefined();
      }
    }
    for (const [kind, crops] of Object.entries(emberCrops())) for (const c of crops) expect(cut(c.x, c.z), kind).toBe(false);
  });

  it('writes on a gravestone nearer the eye than the stone is drawn', () => {
    expect(BOARD_NUDGE.factor).toBeLessThan(GROUND_NUDGE.factor);
    expect(BOARD_NUDGE.units).toBeLessThan(GROUND_NUDGE.units);
    expect(GRAVE_FACE.z).toBeGreaterThan(0.09);
  });
});
