import { afterEach, describe, expect, it } from 'vitest';
import { BEACH_TOP_M } from '../../beach';
import { EARTH_EPOCH_MS, EARTH_RADIUS, setEarthPoseTime, type Vec3 } from '../../earth';
import { getVillageDockSite } from '../../sea/dockSite';
import { groundElevationAt } from '../../groundHeight';
import { getMapLandmarks } from '../../mapLandmarks';
import { evolvedOnRay, publishLife, traitsOfEvolved, _resetEvolvedHarvestForTest } from '../../../world/evolvedHarvest';
import { lifeSites, placeOf, traceSpecies } from '../../../world/speciesTracing';
import { EPOCH_SECONDS, LANDING_SHARE, LIFE_GENESIS_S, MAX_LIFE_SITES } from '../constants';
import { meadowEnvOf, shoreEnvOf } from '../environment';
import { FIRST_PLANT } from '../firstPlant';
import { FIRST_WALKER, findFirstLander } from '../firstWalker';
import { lifeAt } from '../lifecycle';
import { BASE_CELL_ID, canSettle, genesisCheckpoint, stepCheckpoint } from '../lineage';
import { LifeRuntime } from '../runtime';
import { NEWCOMERS, TIDE_POOL_EPOCH, hasLanded, tidePoolEnvOf } from '../newcomers';
import { arcM, getNurseries } from '../nurseries';
import { FIRST_MEADOW_ID, SHORE_SPACING_M, getMeadows, getNewcomerSites, getShores, lifeSitesNear, lowestGround } from '../shore';

const kinds = NEWCOMERS.map((c) => [c.id, c] as const);
const sitesOf = (id: string) => getNewcomerSites().filter((s) => s.id.startsWith(`${id}-`));

afterEach(() => _resetEvolvedHarvestForTest());

describe('the newcomers', () => {
  it.each(kinds)('%s is what its tide pool gives, out of the sea as it is on the day', (_id, c) => {
    const sea = getNurseries().find((n) => n.id === c.lander.nurseryId)!;
    let cp = genesisCheckpoint(sea.env);
    while (cp.epoch < TIDE_POOL_EPOCH) cp = stepCheckpoint(cp, sea.env);
    const pool = { id: sea.id, env: tidePoolEnvOf(sea.env, c.pool) };
    const landOf = () => (c.rooted ? meadowEnvOf : shoreEnvOf)(sea.env);
    expect(findFirstLander([pool], c.lander.epoch - TIDE_POOL_EPOCH + 20, landOf, () => cp)).toEqual(c.lander);
  });

  it('are other species than the first walker and the first plant, each fit for its own ground', () => {
    const all = [FIRST_WALKER, FIRST_PLANT, ...NEWCOMERS.map((c) => c.lander)];
    expect(new Set(all.map((l) => l.speciesId)).size).toBe(all.length);
    for (const c of NEWCOMERS) {
      const land = shoreEnvOf(getNurseries().find((n) => n.id === c.lander.nurseryId)!.env);
      expect(canSettle(Float64Array.from(c.lander.genome), { ...land, rooted: c.rooted }, LANDING_SHARE)).toBe(true);
    }
  });

  it('come ashore one at a time: 2, 10 and 17 January 2027', () => {
    const day = (epoch: number) => new Date(EARTH_EPOCH_MS + (LIFE_GENESIS_S + epoch * EPOCH_SECONDS) * 1000).toISOString().slice(0, 16);
    expect(Object.fromEntries(NEWCOMERS.map((c) => [c.id, day(c.lander.epoch)])))
      .toEqual({ bloom: '2027-01-02T05:10', suneater: '2027-01-10T12:50', runner: '2027-01-17T17:00' });
  });

  it('each have a place by every nursery, clear of every other place', () => {
    const jetty = getVillageDockSite()!.jettyStart;
    const others = [...getShores(), ...getMeadows()];
    for (const c of NEWCOMERS) {
      const own = sitesOf(c.id);
      expect(own).toHaveLength(getNurseries().length);
      expect(own.filter((s) => s.id === `${c.id}-first`)).toHaveLength(1);
      expect(own.filter((s) => s.nearVillage)).toHaveLength(1);
      for (const s of own) {
        if (c.rooted) expect(lowestGround(s.home, s.e1, s.e2)).toBeGreaterThanOrEqual(BEACH_TOP_M);
        expect(arcM(s.home, jetty)).toBeGreaterThan(SHORE_SPACING_M / 2);
        for (const o of others) expect(arcM(s.home, o.home)).toBeGreaterThanOrEqual(SHORE_SPACING_M);
        others.push(s);
      }
    }
    const everywhere = lifeSites().filter((s) => !s.on);
    expect(everywhere).toHaveLength(MAX_LIFE_SITES);
    for (const key of [(s: typeof others[0]) => s.id, (s: typeof others[0]) => s.env.seed]) expect(new Set(everywhere.map(key)).size).toBe(MAX_LIFE_SITES);
  });

  it.each(kinds)('%s: nothing lives in its places before it lands, and its own kind does after', (id, c) => {
    for (const s of sitesOf(id)) {
      const at = s.env.founder!.epoch;
      expect(at).toBeGreaterThanOrEqual(c.lander.epoch);
      expect(lifeAt(s.env, at - 1, 100).colony.count).toBe(0);
      const landing = LIFE_GENESIS_S + at * EPOCH_SECONDS;
      expect([hasLanded(s, landing - 1), hasLanded(s, landing)]).toEqual([false, true]);
      const { checkpoint, colony } = lifeAt(s.env, at + 40, 75);
      expect(colony.count).toBeGreaterThan(0);
      expect(checkpoint.lineages.every((l) => l.rootId === BASE_CELL_ID)).toBe(true);
    }
    expect(lifeAt(sitesOf(id)[0].env, c.lander.epoch, 0).checkpoint.lineages.map((l) => l.speciesId)).toContain(c.lander.speciesId);
  });

  it.each(kinds)('%s: can be met by a click, and found again for its picture', (id, c) => {
    const nursery = sitesOf(id)[0];
    const epoch = c.lander.epoch + 30;
    const life = lifeAt(nursery.env, epoch, 20);
    publishLife([{ nursery, life, ready: true }], 0, 0, 96);
    const { cells } = life.colony;
    const v = nursery.home.map((h, a) => h + (nursery.e1[a] * (cells.x[0] - cells.vx[0]) + nursery.e2[a] * (cells.z[0] - cells.vz[0])) / EARTH_RADIUS);
    const l = Math.hypot(...v);
    const n = v.map((x) => x / l) as Vec3;
    const { body } = evolvedOnRay(n.map((x) => x * (EARTH_RADIUS + groundElevationAt(n) + 10)) as Vec3, n.map((x) => -x) as Vec3)!;
    expect(body.siteId).toBe(nursery.id);
    const discoveredAt = EARTH_EPOCH_MS + (LIFE_GENESIS_S + (epoch + 0.1) * EPOCH_SECONDS) * 1000;
    const work = traceSpecies([{ speciesId: body.speciesId, ...traitsOfEvolved(body)!, discoveredAt }], [nursery], epoch + 1);
    let step = work.next();
    while (!step.done) step = work.next();
    const trace = (step.value as Exclude<typeof step.value, void>).get(body.speciesId)!;
    expect(trace).toMatchObject({ epoch, lineage: { rootId: BASE_CELL_ID } });
    expect(placeOf(trace.site)).toMatch(c.rooted ? /^in a meadow, / : /^on a beach, /);
  });

  it('are pinned on the map where they came ashore and on the village island, each once it has landed', () => {
    getNewcomerSites();
    const pins = (seconds: number) => {
      setEarthPoseTime(seconds);
      return getMapLandmarks().filter((m) => NEWCOMERS.some((c) => c.label === m.label)).map((m) => m.label).sort();
    };
    const of = (id: string) => sitesOf(id).map((s) => LIFE_GENESIS_S + s.env.founder!.epoch * EPOCH_SECONDS);
    try {
      expect(pins(Math.min(...of('bloom')) - 1)).toEqual([]);
      expect(pins(Math.min(...of('bloom')))).toEqual(['Flowers']);
      expect(pins(Math.max(...of('bloom')))).toEqual(['Flowers', 'Flowers']);
      expect(pins(Math.max(...of('runner')))).toEqual(['Flowers', 'Flowers', 'Runners', 'Runners', 'Sun-eaters', 'Sun-eaters']);
    } finally {
      setEarthPoseTime(null);
    }
  });

  it('never hide the life already there while their own places are still empty', () => {
    // At the flowers' village meadow all three newcomers' lie nearer than today's walkers.
    const n = sitesOf('bloom').find((s) => s.nearVillage)!.home;
    const near = lifeSitesNear(n, 170);
    const living = near.filter((s) => !NEWCOMERS.some((c) => s.id.startsWith(`${c.id}-`)));
    expect(near.indexOf(living[0])).toBe(3);
    const drawn = (epoch: number, level: 0 | 1) => new LifeRuntime().step({ alive: true, epoch, tick: 0, fraction: 0 }, near, level).map((r) => r.nursery.id);
    expect(drawn(TIDE_POOL_EPOCH, 0)).toEqual(living.slice(0, 2).map((s) => s.id));
    expect(drawn(TIDE_POOL_EPOCH, 1)).toEqual([living[0].id]);
    // Once it has landed, it is there.
    expect(drawn(near[0].env.founder!.epoch, 1)).toEqual([near[0].id]);
  });

  it('are drawn where a player stands, beside the life already there', () => {
    const first = sitesOf('bloom').find((s) => s.id === 'bloom-first')!;
    expect(lifeSitesNear(first.home, 5)).toEqual([first]);
    const meadow = getMeadows().find((m) => m.id === FIRST_MEADOW_ID)!;
    expect(lifeSitesNear(meadow.home, 5)).toEqual([meadow]);
  });
});
