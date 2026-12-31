import { describe, expect, it } from 'vitest';
import { getEarthPoseAt, type Vec3 } from '../../earth';
import { PLANETS, PLANET_IDS, planetPose } from '../../planets';
import { EPOCH_SECONDS, LIFE_GENESIS_S, SETTLING_EPOCH } from '../constants';
import { defaultEnv, solarHourOf, type NurseryEnv } from '../environment';
import { lifeAt, lifeClockAt } from '../lifecycle';
import { BASE_CELL_ID, EARTH_LIFE, ROOT_SPECIES_ID } from '../lifeWorld';
import { D_VIABLE, DERIVED, derive } from '../model';
import { getNurseries, type Nursery } from '../nurseries';
import { genomeHash, hash32 } from '../operators';
import { planetLife, solarDayOf } from '../planetLife';
import { hardSeasonAt } from '../seasons';
import { getMeadows, getPondBed, getShores } from '../shore';

const bits = (a: Float64Array): number => new Uint32Array(a.slice().buffer).reduce((h, x) => hash32(h, x), 0);

/** Every bit of a place's lineages and of its colony, late in an epoch well after settling. */
function fingerprint(s: Nursery): number {
  const { checkpoint: cp, colony } = lifeAt(s.env, SETTLING_EPOCH + 700, 140);
  const past = cp.lineages.reduce(
    (h, l) => hash32(h, l.id, l.rootId, l.speciesId, l.speciesParentId, l.generation, genomeHash(l.genome), bits(l.genome), bits(l.traits), bits(Float64Array.of(l.share))),
    hash32(cp.speciations, cp.extinctions, cp.lostSpecies),
  );
  const c = colony.cells;
  return [c.energy, c.x, c.z].reduce((h, a) => hash32(h, bits(a.subarray(0, colony.count))), hash32(past, colony.count, colony.births, colony.deaths));
}

describe('life on other worlds', () => {
  it('leaves every place on Earth exactly as it was before there were other worlds', () => {
    const all = [...getNurseries(), ...getShores(), ...getMeadows(), getPondBed()!];
    expect(all.map(fingerprint)).toEqual([
      4053972174, 1348645994, 538620114, 3488452543, 3977491272, 1307194273, 3137674915, 692981814, 2787613218,
      3587247089, 2494339633, 2212220266, 3986495622, 510018773, 1116189140, 3321810606, 2339135730, 3172788262,
      511348531, 708912110, 2466480811, 1862964125, 1057318275, 577000100, 4216904195,
    ]);
  });

  it('says the same with the Earth named as with no world at all', () => {
    const env = getMeadows()[0].env;
    expect(lifeAt({ ...env, world: EARTH_LIFE }, SETTLING_EPOCH + 50, 20).checkpoint).toEqual(lifeAt(env, SETTLING_EPOCH + 50, 20).checkpoint);
  });

  it('gives every planet its own first cell, descends all its life from it, and starts it on its own date', () => {
    const start = LIFE_GENESIS_S + 5_000_000;
    const roots = new Set([BASE_CELL_ID]);
    const species = new Set([ROOT_SPECIES_ID]);
    for (const id of PLANET_IDS) {
      const world = planetLife(id, start);
      roots.add(world.baseCellId);
      species.add(world.rootSpeciesId);
      expect(lifeClockAt(start - 1, world).alive).toBe(false);
      expect(lifeClockAt(start + 3 * EPOCH_SECONDS, world)).toMatchObject({ alive: true, epoch: 3, tick: 0 });
      const env = { ...defaultEnv(7), world };
      expect(lifeAt(env, 0, 0).checkpoint.lineages).toMatchObject([{ rootId: world.baseCellId, speciesId: world.rootSpeciesId }]);
      const later = lifeAt(env, 400, 0).checkpoint;
      expect(later.speciations).toBeGreaterThan(0);
      expect(later.lineages.every((l) => l.rootId === world.baseCellId)).toBe(true);
    }
    expect([roots.size, species.size]).toEqual([4, 4]);
  });

  it('lights life by the day its planet really has', () => {
    // How far round (turns) the Sun has gone over the planet's own ground.
    const sunAround = (id: (typeof PLANET_IDS)[number], seconds: number) => {
      const pose = getEarthPoseAt(seconds);
      const p = planetPose(id, pose);
      const to = [0, 1, 2].map((k) => pose.sun[k] - p.at[k]) as Vec3;
      const along = (v: Vec3) => v[0] * to[0] + v[1] * to[1] + v[2] * to[2];
      return Math.atan2(along(p.z), along(p.x)) / (2 * Math.PI);
    };
    for (const id of PLANET_IDS) {
      // At half years the lean of its axis evens out, so only the mean day is left; and a turn
      // against the stars, taken for a day, would be half a day out by then.
      const days = Math.round((2.5 * PLANETS[id].year) / solarDayOf(id));
      const off = sunAround(id, days * solarDayOf(id)) - sunAround(id, 0);
      expect(Math.abs(off - Math.round(off)), id).toBeLessThan(0.02);
      const env = { ...defaultEnv(), world: planetLife(id, 1000) };
      expect(solarHourOf(env, 0, 0)).toBeCloseTo((1000 / solarDayOf(id)) * 24, 6);
    }
  });

  it('asks a stiffer body of a heavier world, and settles each world at its own epoch', () => {
    const standing = (pull: number, mass = 1) => {
      const env: NurseryEnv = { ...defaultEnv(), land: true, rooted: true, world: { ...EARTH_LIFE, pull } };
      // A big, stiff, watertight body that stays where it is.
      const g = Float64Array.from([0.05, 0.9, mass, 0.6, 0.3, 0, 0.5, 0.5, mass, 0.6, 0, 0.4, 0.1, 0.5, 0.5, 0.1]);
      const out = new Float64Array(DERIVED);
      derive(g, 0, env, out, 0);
      return out[D_VIABLE];
    };
    expect(standing(0.4)).toBeGreaterThan(0);
    expect(standing(1.4)).toBeLessThan(0);
    const hard = (settlingEpoch: number) => {
      const env: NurseryEnv = { ...defaultEnv(), land: true, world: { ...EARTH_LIFE, settlingEpoch } };
      return Array.from({ length: 2000 }, (_, e) => hardSeasonAt(env, e)).filter(Boolean).length;
    };
    expect(hard(5000)).toBeGreaterThan(20 * Math.max(1, hard(0)));
  });
});
