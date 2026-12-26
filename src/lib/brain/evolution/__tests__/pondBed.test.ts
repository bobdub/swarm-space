import { afterEach, describe, expect, it } from 'vitest';
import { EARTH_RADIUS, type Vec3 } from '../../earth';
import { getPondCarve, pondDepthAt } from '../../nature/pondCarve';
import { travel } from '../../sea/dockSite';
import { _resetEvolvedHarvestForTest, evolvedInReach, publishLife, strandedCatch } from '@/lib/world/evolvedHarvest';
import { LANDING_EPOCH, LANDING_SHARE, NURSERY_RADIUS_M, POND_PLANTS_VIEW_M, SPROUT_EPOCH } from '../constants';
import { FIRST_PLANT, isMushroom } from '../firstPlant';
import { FIRST_WALKER } from '../firstWalker';
import { settledKin } from '../kin';
import { CATTAIL_MAX_WATER_M, pondHabit, pondPlantHeight } from '../pondHabit';
import { NurseryLife, lifeAt, stepTick } from '../lifecycle';
import { BASE_CELL_ID, canSettle } from '../lineage';
import { DERIVED, D_VIABLE, baseGenome, derive, liftOf } from '../model';
import { isNurseryWater } from '../nurseries';
import { exposureTo } from '../seasons';
import { POND_BED_ID, getMeadows, getPondBed, lifeSitesNear } from '../shore';

const bed = getPondBed()!;
const d = new Float64Array(DERIVED);
const placeOf = (x: number, z: number): Vec3 => {
  const v = [0, 1, 2].map((a) => bed.home[a] + (bed.e1[a] * x + bed.e2[a] * z) / EARTH_RADIUS);
  const l = Math.hypot(v[0], v[1], v[2]);
  return [v[0] / l, v[1] / l, v[2] / l];
};

afterEach(() => _resetEvolvedHarvestForTest());

describe("the plants on the pond's bed", () => {
  it('descend from the first plant, after it reached the village meadow', () => {
    const meadow = getMeadows().find((m) => m.nearVillage)!;
    expect(bed.id).toBe(POND_BED_ID);
    expect(bed.env.founder!.genome).toEqual(FIRST_PLANT.genome);
    expect(bed.env.founder!.epoch).toBeGreaterThan(meadow.env.founder!.epoch);
    expect(bed.env.founder!.epoch).toBeGreaterThan(SPROUT_EPOCH);
    expect(isNurseryWater(bed.home)).toBe(false);
  });

  it('live there as rooted bodies only', () => {
    expect(canSettle(Float64Array.from(FIRST_PLANT.genome), bed.env, LANDING_SHARE)).toBe(true);
    expect(canSettle(Float64Array.from(FIRST_WALKER.genome), bed.env, LANDING_SHARE)).toBe(false);
    expect(canSettle(baseGenome(), bed.env, LANDING_SHARE)).toBe(false);
    derive(Float64Array.from(FIRST_PLANT.genome), 0, bed.env, d, 0);
    expect(d[D_VIABLE]).toBeGreaterThan(0);
    expect(exposureTo('drought', bed.env, Float64Array.from(FIRST_PLANT.genome), Float64Array.from(FIRST_PLANT.traits), d, 0, 1)).toBe(0);
  });

  it('float the more the lighter they are', () => {
    expect(liftOf(1.1)).toBe(0);
    expect(liftOf(0.96)).toBeCloseTo(0.5);
    expect(liftOf(0.8)).toBe(1);
  });

  it('are still there, evolved, and mostly plants through the days after the landing', () => {
    const life = new NurseryLife(bed.env);
    let plants = 0, all = 0;
    for (let e = LANDING_EPOCH + 144; e < LANDING_EPOCH + 144 * 5; e += 12) {
      life.advanceTo(e, 0, { epochs: Infinity, ticks: 0 });
      for (const l of life.checkpoint.lineages) {
        expect(l.rootId).toBe(BASE_CELL_ID);
        derive(l.genome, 0, bed.env, d, 0);
        all += l.share;
        if (!isMushroom(d)) plants += l.share;
      }
    }
    expect(life.checkpoint.speciations).toBeGreaterThan(50);
    expect(plants / all).toBeGreaterThan(0.6);
  });

  it('stand where there is water over them, the same on every device', () => {
    const life = lifeAt(bed.env, LANDING_EPOCH + 200, 60);
    const again = lifeAt(bed.env, LANDING_EPOCH + 200, 60);
    expect(Array.from(again.colony.cells.x)).toEqual(Array.from(life.colony.cells.x));
    for (let t = 0; t < 40; t++) stepTick(life.colony, bed.env);
    const c = life.colony;
    expect(c.count).toBeGreaterThan(5);
    for (let i = 0; i < c.count; i++) expect(pondDepthAt(placeOf(c.cells.x[i], c.cells.z[i]))).toBeGreaterThan(0.25);
    // The furthest any body can be from the middle.
    for (let k = 0; k < 24; k++) {
      const a = (k / 24) * Math.PI * 2;
      expect(pondDepthAt(placeOf(Math.cos(a) * NURSERY_RADIUS_M * 0.95, Math.sin(a) * NURSERY_RADIUS_M * 0.95))).toBeGreaterThan(0.25);
    }
  });

  it('are drawn as water plants: cattails in the shallows, lilies and waterweed deeper', () => {
    const seen = new Set<string>();
    for (let e = LANDING_EPOCH + 540; e < LANDING_EPOCH + 1000; e += 144) {
      const { cells, count } = lifeAt(bed.env, e, 60).colony;
      for (let i = 0; i < count; i++) {
        const water = pondDepthAt(placeOf(cells.x[i], cells.z[i]));
        derive(cells.genome, i * 16, bed.env, d, 0);
        const habit = pondHabit(water, isMushroom(d) ? 0 : 1, cells.x[i], cells.z[i]);
        seen.add(habit);
        if (habit === 'cattail') {
          expect(water).toBeLessThanOrEqual(CATTAIL_MAX_WATER_M);
          expect(pondPlantHeight(habit, water, 0, 1)).toBeGreaterThan(water + 0.5);
        } else expect(pondPlantHeight(habit, water, 1, 1)).toBeLessThanOrEqual(water);
      }
    }
    expect([...seen].sort()).toEqual(['cattail', 'lily', 'weed']);
    // What makes no food of its own needs no light, wherever it stands.
    expect(pondHabit(0.4, 0.2, 1, 1)).toBe('weed');
  });

  it('are in sight only near the pond, so they take no place from life further off', () => {
    const at = (m: number) => lifeSitesNear(travel(bed.home, bed.e1.map((v) => v / Math.hypot(...bed.e1)) as Vec3, m), 170).map((s) => s.id);
    expect(at(5)[0]).toBe(POND_BED_ID);
    expect(at(POND_PLANTS_VIEW_M + 5)).not.toContain(POND_BED_ID);
  });

  it('are never offered to a fishing line, whatever they resemble', () => {
    // An epoch in which a settled lineage here is nearest to a fish.
    const life = new NurseryLife(bed.env);
    let e = bed.env.founder!.epoch;
    const fishKin = () => [...settledKin(life.checkpoint, bed.env)].find(([, k]) => k === 'fish')?.[0];
    while (e < LANDING_EPOCH && fishKin() === undefined) life.advanceTo(++e, 0, { epochs: Infinity, ticks: 0 });
    const kin = fishKin();
    expect(kin).toBeDefined();
    publishLife([{ nursery: bed, life, ready: true }], e, 0, 96);
    const { cells, count } = life.colony;
    const i = Array.from({ length: count }, (_, j) => j).find((j) => cells.lineage[j] === kin)!;
    const n = placeOf(cells.x[i], cells.z[i]);
    expect(evolvedInReach(n, getPondCarve().level)).not.toBeNull();
    for (const dir of [bed.e1, bed.e2, bed.e1.map((v) => -v) as Vec3, bed.e2.map((v) => -v) as Vec3]) {
      expect(strandedCatch(n, dir, 12)).toBeNull();
    }
  });
});
