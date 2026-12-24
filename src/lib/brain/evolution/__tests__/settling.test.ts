import { describe, expect, it } from 'vitest';
import { EARTH_EPOCH_MS } from '../../earth';
import { EPOCH_SECONDS, LIFE_GENESIS_S, MAX_LINEAGES, SETTLING_EPOCH, STABLE_EPOCHS } from '../constants';
import { hash32, genomeHash } from '../operators';
import { NurseryLife } from '../lifecycle';
import { genesisCheckpoint, stepCheckpoint, type Checkpoint } from '../lineage';
import { getNurseries, type Nursery } from '../nurseries';
import { getMeadows, getPondBed, getShores } from '../shore';

/** Epochs in an in-game day. */
const DAY = 144 / 7;
const until = (s: Nursery, epoch: number) => {
  let cp = genesisCheckpoint(s.env);
  while (cp.epoch < epoch) cp = stepCheckpoint(cp, s.env);
  return cp;
};
/** One hash per place of its lineages at SETTLING_EPOCH. */
const HISTORY = [9981658, 952851836, 3410817032, 2801289919];
const speciesOf = (cp: Checkpoint) => new Set(cp.lineages.map((l) => l.speciesId));

describe('life from the settling epoch on', () => {
  it('begins on 25 December 2026 and leaves everything before it as it was', () => {
    expect((LIFE_GENESIS_S + SETTLING_EPOCH * EPOCH_SECONDS) * 1000 + EARTH_EPOCH_MS).toBe(Date.UTC(2026, 11, 25, 2));
    // Recorded with the rules as they were before settling existed.
    const sites = [getNurseries()[0], getShores()[0], getMeadows()[0], getPondBed()!];
    expect(sites.map((s) => {
      const cp = until(s, SETTLING_EPOCH);
      expect(cp.lineages.every((l) => !l.stable && l.provenEpochs === 0)).toBe(true);
      return cp.lineages.reduce((h, l) => hash32(h, l.id, l.speciesId, genomeHash(l.genome)), cp.speciations);
    })).toEqual(HISTORY);
  });

  it('lets every kind of place grow stable species that are never lost, while others last about 49 in-game days', () => {
    const kinds = { sea: getNurseries(), shore: getShores(), meadow: getMeadows(), pond: [getPondBed()!] };
    const lives: number[] = [];
    for (const [kind, sites] of Object.entries(kinds)) {
      let settled = 0;
      let lost = 0;
      let crowded = 0;
      let tooSoon = 0;
      for (const s of sites) {
        let cp = until(s, SETTLING_EPOCH);
        const stable = new Set<number>();
        const since = new Map<number, number>();
        for (let i = 0; i < 300 * DAY; i++) {
          const living = speciesOf(cp);
          for (const l of cp.lineages) if (l.stable) stable.add(l.speciesId);
          if (i < STABLE_EPOCHS && stable.size) tooSoon++;
          for (const id of living) if (!since.has(id)) since.set(id, i);
          for (const [id, from] of since) {
            if (living.has(id)) continue;
            if (stable.has(id)) lost++;
            else lives.push((i - from) / DAY);
            since.delete(id);
          }
          if (cp.lineages.length > MAX_LINEAGES || cp.lineages.reduce((a, l) => a + l.share, 0) > 1 + 1e-9) crowded++;
          cp = stepCheckpoint(cp, s.env);
        }
        if (stable.size) settled++;
      }
      expect({ lost, crowded, tooSoon, settled }, kind).toEqual({ lost: 0, crowded: 0, tooSoon: 0, settled: sites.length });
    }
    lives.sort((a, b) => a - b);
    expect(lives.length).toBeGreaterThan(80);
    // One world holds few species, so this is looser than the simulation the rules were tuned in.
    expect(lives[lives.length >> 1]).toBeGreaterThan(35);
    expect(lives[lives.length >> 1]).toBeLessThan(70);
  }, 30_000);

  it('is the same life however a device catches up', () => {
    const s = getShores()[0];
    const epoch = SETTLING_EPOCH + STABLE_EPOCHS + 300;
    const jump = new NurseryLife(s.env);
    jump.advanceTo(epoch, 5, { epochs: Infinity, ticks: Infinity });
    const sliced = new NurseryLife(s.env);
    while (!sliced.advanceTo(epoch, 5, { epochs: 400, ticks: 8 }));
    expect(sliced.checkpoint).toEqual(jump.checkpoint);
  });
});
