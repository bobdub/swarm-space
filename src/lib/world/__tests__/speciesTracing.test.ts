import { describe, expect, it } from 'vitest';
import { Color } from 'three';
import { EARTH_EPOCH_MS } from '@/lib/brain/earth';
import { EPOCH_SECONDS, LIFE_GENESIS_S } from '@/lib/brain/evolution/constants';
import { ownColor } from '@/lib/brain/evolution/display';
import { genesisCheckpoint, stepCheckpoint, type Lineage } from '@/lib/brain/evolution/lineage';
import type { Nursery } from '@/lib/brain/evolution/nurseries';
import { getMeadows, getPondBed, getShores } from '@/lib/brain/evolution/shore';
import { placeOf, traceSpecies } from '@/lib/world/speciesTracing';
import type { Discovery } from '@/lib/world/speciesNamesStore';

const MET = 3300;
const NOW = 3600;

function linesAt(site: Nursery, epoch: number): Lineage[] {
  let cp = genesisCheckpoint(site.env);
  while (cp.epoch < epoch) cp = stepCheckpoint(cp, site.env);
  return cp.lineages;
}

const found = (l: Lineage, rooted: boolean): Discovery => ({
  speciesId: l.speciesId, rooted, elements: [1, 0, 0, 0, 0, 0],
  swatch: `#${ownColor(new Color(), l.traits, 0).getHexString()}`,
  discoveredAt: EARTH_EPOCH_MS + (LIFE_GENESIS_S + (MET + 0.5) * EPOCH_SECONDS) * 1000,
});

function trace(wanted: Discovery[], sites: Nursery[]) {
  const work = traceSpecies(wanted, sites, NOW);
  let step = work.next();
  while (!step.done) step = work.next();
  return step.value as Exclude<typeof step.value, void>;
}

describe('tracing discovered species', () => {
  it('meets each again where and as it was, and tells the living from the lost', () => {
    const [shore, meadow] = [getShores()[1], getMeadows()[1]];
    const met = [shore, meadow].flatMap((site) => {
      const seen = new Set<number>();
      return linesAt(site, MET).filter((l) => !seen.has(l.speciesId) && seen.add(l.speciesId)).map((line) => ({ site, line }));
    });
    const traces = trace(met.map(({ site, line }) => found(line, site.env.rooted === true)), [shore, meadow]);
    let lost = 0;
    for (const { site, line } of met) {
      const t = traces.get(line.speciesId)!;
      expect(t.site.id).toBe(site.id);
      expect(t.epoch).toBe(MET);
      expect([...t.lineage.traits]).toEqual([...line.traits]);
      if (!linesAt(site, NOW).some((l) => l.speciesId === line.speciesId)) {
        expect(t.livesAt).toEqual([]);
        lost++;
      }
    }
    expect(lost).toBeGreaterThan(0);
    expect([...traces.values()].some((t) => t!.livesAt.length > 0)).toBe(true);
  });

  it('has nothing to show for a species that never lived, or not as it was seen', () => {
    const meadow = getMeadows()[1];
    const line = linesAt(meadow, MET)[0];
    expect(trace([{ ...found(line, true), speciesId: 12345 }], [meadow]).get(12345)).toBeNull();
    expect(trace([found(line, false)], [meadow]).get(line.speciesId)).toBeNull();
  });

  it('says where a place is from the village', () => {
    expect(placeOf(getMeadows()[1])).toMatch(/^in a meadow, \d+ m [NESW]{1,2} of the village$/);
    expect(placeOf(getPondBed()!)).toBe('in the village pond');
  });
});
