import { describe, expect, it } from 'vitest';
import { BEACH_TOP_M } from '../../beach';
import { getVillageDockSite } from '../../sea/dockSite';
import { LANDING_EPOCH, LANDING_SHARE, MAX_CELLS, MUSHROOM_EPOCH, NURSERY_RADIUS_M, SPECIES_MIN_EPOCHS, SPROUT_EPOCH } from '../constants';
import { meadowEnvOf } from '../environment';
import { FIRST_PLANT, findFirstPlant, isMushroom } from '../firstPlant';
import { FIRST_WALKER } from '../firstWalker';
import { lifeAt, stepTick } from '../lifecycle';
import { BASE_CELL_ID, canSettle, genesisCheckpoint, stepCheckpoint } from '../lineage';
import { D_PHENO, DERIVED, baseGenome, derive } from '../model';
import { arcM, getNurseries } from '../nurseries';
import { FIRST_MEADOW_ID, MEADOW_JETTY_CLEAR_M, SHORE_SPACING_M, getMeadows, getShores, lowestGround } from '../shore';

const plant = Float64Array.from(FIRST_PLANT.genome);
const meadows = getMeadows();
const first = meadows.find((m) => m.id === FIRST_MEADOW_ID)!;
const d = new Float64Array(DERIVED);

describe('the first plant', () => {
  it('is what a full replay of every ocean nursery finds, long before the first walker', () => {
    expect(findFirstPlant(getNurseries(), SPROUT_EPOCH - 1)).toBeNull();
    expect(findFirstPlant(getNurseries(), SPROUT_EPOCH + 100)).toEqual(FIRST_PLANT);
    expect(SPROUT_EPOCH).toBeLessThan(LANDING_EPOCH);
  });

  it('makes its own food, so it is not a mushroom', () => {
    derive(plant, 0, first.env, d, 0);
    expect(d[D_PHENO + 1]).toBeGreaterThan(0.5);
    expect(isMushroom(d)).toBe(false);
  });

  it('cannot live as a walker, nor a walker or the base cell as a plant', () => {
    const sea = getNurseries().find((n) => n.id === FIRST_PLANT.nurseryId)!;
    const meadow = meadowEnvOf(sea.env);
    expect(canSettle(plant, meadow, LANDING_SHARE)).toBe(true);
    expect(canSettle(plant, { ...meadow, rooted: false }, LANDING_SHARE)).toBe(false);
    expect(canSettle(Float64Array.from(FIRST_WALKER.genome), meadow, LANDING_SHARE)).toBe(false);
    expect(canSettle(baseGenome(), meadow, LANDING_SHARE)).toBe(false);
  });
});

describe('the meadows', () => {
  it('lie on grass, apart from each other, the beaches and the jetty', () => {
    expect(meadows).toHaveLength(getNurseries().length);
    const jetty = getVillageDockSite()!.jettyStart;
    meadows.forEach((m, i) => {
      expect(lowestGround(m.home, m.e1, m.e2)).toBeGreaterThanOrEqual(BEACH_TOP_M);
      expect(arcM(m.home, jetty)).toBeGreaterThanOrEqual(MEADOW_JETTY_CLEAR_M);
      for (const s of [...getShores(), ...meadows.slice(0, i)]) expect(arcM(m.home, s.home)).toBeGreaterThanOrEqual(SHORE_SPACING_M);
    });
  });

  it('grow the first mushroom out of the first plant, in the recorded epoch', () => {
    let found = Infinity;
    for (const m of meadows) {
      let cp = genesisCheckpoint(m.env);
      while (cp.epoch < MUSHROOM_EPOCH && found > cp.epoch) {
        cp = stepCheckpoint(cp, m.env);
        for (const l of cp.lineages) {
          expect(l.rootId).toBe(BASE_CELL_ID);
          derive(l.genome, 0, m.env, d, 0);
          if (l.viableEpochs >= SPECIES_MIN_EPOCHS && isMushroom(d)) found = Math.min(found, cp.epoch);
        }
      }
    }
    expect(found).toBe(MUSHROOM_EPOCH);
  });

  it('keep every body where it took hold, the same on every device', () => {
    const life = lifeAt(first.env, LANDING_EPOCH, 60);
    const again = lifeAt(first.env, LANDING_EPOCH, 60).colony;
    const c = life.colony;
    expect(Array.from(again.cells.x)).toEqual(Array.from(c.cells.x));
    expect(c.count).toBeGreaterThan(5);
    const places = () => new Set(Array.from({ length: c.count }, (_, i) => `${c.cells.x[i]},${c.cells.z[i]}`));
    for (let t = 0; t < 40; t++) {
      const before = places(), births = c.births, deaths = c.deaths;
      stepTick(c, first.env);
      const kept = [...places()].filter((p) => before.has(p)).length;
      // A parent stays put when it spreads: only the dead leave their place.
      expect(kept).toBeGreaterThanOrEqual(before.size - (c.deaths - deaths));
      expect(c.births).toBeGreaterThanOrEqual(births);
    }
    expect(c.births).toBeGreaterThan(0);
    expect(c.count).toBeLessThanOrEqual(MAX_CELLS);
    for (let i = 0; i < c.count; i++) expect(Math.hypot(c.cells.x[i], c.cells.z[i])).toBeLessThanOrEqual(NURSERY_RADIUS_M);
  });
});
