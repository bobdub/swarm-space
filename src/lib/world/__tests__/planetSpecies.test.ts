import { afterEach, describe, expect, it } from 'vitest';
import { EARTH_EPOCH_MS, type Vec3 } from '@/lib/brain/earth';
import { EPOCH_SECONDS } from '@/lib/brain/evolution/constants';
import { lifeAt } from '@/lib/brain/evolution/lifecycle';
import type { Nursery } from '@/lib/brain/evolution/nurseries';
import { PLANET_LIFE, getAllPlanetLife } from '@/lib/brain/evolution/planetSites';
import { EARTH_LIFE } from '@/lib/brain/evolution/lifeWorld';
import { evolvedInReach, evolvedOnRay, findEvolved, publishLife, traitsOfEvolved, _resetEvolvedHarvestForTest } from '@/lib/world/evolvedHarvest';
import { placeOf, traceSpecies } from '@/lib/world/speciesTracing';

const site = (id: string) => getAllPlanetLife().find((s) => s.id === id)!;
/** Places on the planets, each once something lives there: epoch, and how the wiki says where. */
const PLACES: [Nursery, number, string][] = [
  [site('verdane-pool-2'), 300, 'in a pool on Verdane'],
  [site('meadow-verdane-pool-2'), 1900, 'in a meadow on Verdane'],
  [site('shore-verdane-pool-2'), 7000, 'on a shore on Verdane'],
  [site('cindra-pool-1'), 300, 'in a pool on Cindra'],
  [site('meadow-cindra-pool-3'), 2700, 'in a meadow on Cindra'],
  [site('nivara-pool-1'), 300, 'in a pool on Nivara'],
  [site('shore-nivara-pool-1'), 2900, 'on a shore on Nivara'],
];

afterEach(() => _resetEvolvedHarvestForTest());

describe('species of the planets', () => {
  it.each(PLACES)('can be met by a click and found again: %#', (nursery, epoch, where) => {
    const world = nursery.on!.id;
    const { life: { genesisS, baseCellId } } = PLANET_LIFE[world];
    const later = (genesisS - EARTH_LIFE.genesisS) / EPOCH_SECONDS;
    const life = lifeAt(nursery.env, epoch, 20);
    const { cells: c, count } = life.colony;
    expect(count).toBeGreaterThan(0);
    publishLife([{ nursery, life, ready: true }], 0, 0, 96);

    // Straight down on the first of them from 10 m up.
    const R = nursery.on!.radius;
    const v = nursery.home.map((h, a) => h + (nursery.e1[a] * (c.x[0] - c.vx[0]) + nursery.e2[a] * (c.z[0] - c.vz[0])) / R);
    const l = Math.hypot(...v);
    const n = v.map((x) => x / l) as Vec3;
    const from = n.map((x) => x * (R + nursery.on!.groundAt(n) + 10)) as Vec3;
    const down = n.map((x) => -x) as Vec3;
    const hit = evolvedOnRay(from, down, world)!;
    expect(hit.body.siteId).toBe(nursery.id);
    // A tool reaches it there, and from the Earth there is nothing.
    expect(evolvedInReach(n, hit.body.height, world)).not.toBeNull();
    expect(evolvedOnRay(from, down)).toBeNull();
    expect(evolvedInReach(n, hit.body.height)).toBeNull();
    for (const work of ['gather', 'chop', 'hunt', 'other'] as const) expect(findEvolved(n, hit.body.height, work)).toEqual({ body: null, spent: null });

    // The wiki meets it again, as it looked, by the day it was found.
    const looks = traitsOfEvolved(hit.body)!;
    const discoveredAt = EARTH_EPOCH_MS + (genesisS + (epoch + 0.1) * EPOCH_SECONDS) * 1000;
    const work = traceSpecies([{ speciesId: hit.body.speciesId, ...looks, discoveredAt }], [nursery], later + epoch + 1);
    let step = work.next();
    while (!step.done) step = work.next();
    const trace = (step.value as Exclude<typeof step.value, void>).get(hit.body.speciesId)!;
    expect(trace).toMatchObject({ epoch, lineage: { rootId: baseCellId } });
    expect(placeOf(trace.site)).toBe(where);
  });
});
