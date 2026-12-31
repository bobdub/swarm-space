/** Deaths among evolved life: every peer ends up with the same ones, and evolution goes on from who was left. */
import { beforeEach, describe, expect, it } from 'vitest';
import { setEarthPoseTime } from '@/lib/brain/earth';
import { EPOCH_SECONDS, LIFE_GENESIS_S, RESETTLE_EPOCHS } from '@/lib/brain/evolution/constants';
import { defaultEnv } from '@/lib/brain/evolution/environment';
import { NurseryLife } from '@/lib/brain/evolution/lifecycle';
import { genesisCheckpoint, stepCheckpoint, type Checkpoint } from '@/lib/brain/evolution/lineage';
import { LifeRuntime } from '@/lib/brain/evolution/runtime';
import {
  FIRST_DEATH_EPOCH, _resetEvolvedDeathsForTest, acceptDeaths, deathPages, deathsDigest, keptAt, keptIn, listDeaths, onDeaths, recordDeath, type Deaths,
} from '@/lib/world/evolvedDeaths';

const EPOCH = FIRST_DEATH_EPOCH + 100;
const clockAt = (epoch: number) => setEarthPoseTime(LIFE_GENESIS_S + (epoch + 0.5) * EPOCH_SECONDS);
const death = (more: Partial<Deaths> = {}): Deaths => ({ site: 'shore-1', epoch: EPOCH, lineage: 7, kept: 500, dead: [1], ...more });

beforeEach(() => { clockAt(EPOCH); _resetEvolvedDeathsForTest(); });

describe('what peers know', () => {
  it('is the same in whatever order, and however often, they hear of it', () => {
    const all = [death(), death({ kept: 200, dead: [2, 3] }), death({ kept: 800, dead: [4] }), death({ lineage: 8, kept: 0 })];
    acceptDeaths(all);
    const one = [listDeaths(), deathsDigest()];
    expect(keptAt('shore-1', EPOCH)).toEqual(new Map([[7, 200], [8, 0]]));
    _resetEvolvedDeathsForTest();
    for (const d of [...all, ...all].reverse()) acceptDeaths([d]);
    expect(listDeaths().sort((a, b) => a.lineage - b.lineage)).toEqual(one[0]);
    expect(deathsDigest()).toBe(one[1]);
    expect(acceptDeaths(all)).toBe(0);
  });

  it('is known to differ when as many were killed, but others', () => {
    acceptDeaths([death({ dead: [1] })]);
    const mine = deathsDigest();
    _resetEvolvedDeathsForTest();
    acceptDeaths([death({ dead: [2] })]);
    expect(deathsDigest()).not.toBe(mine);
  });

  it('survives a reload, and keeps only what was left once the epoch is over', () => {
    recordDeath('shore-1', EPOCH, 7, 1, 1, 4);
    _resetEvolvedDeathsForTest(false);
    expect(listDeaths()).toEqual([death({ kept: 250 })]);
    clockAt(EPOCH + 15);
    _resetEvolvedDeathsForTest(false);
    expect(listDeaths()).toEqual([death({ kept: 250, dead: [] })]);
  });

  it('refuses what is no death, and any that would change life from before there were deaths, or to come', () => {
    expect(acceptDeaths([null, 7, death({ epoch: FIRST_DEATH_EPOCH - 1 }), death({ epoch: EPOCH + 2 }), death({ kept: -1 }), death({ kept: 1001 }),
      death({ site: '<b>' }), death({ dead: ['x'] as never }), { ...death(), lineage: 1.5 }])).toBe(0);
    expect(listDeaths()).toEqual([]);
  });

  it('only the last of them ends a lineage, and every page fits a relay', () => {
    recordDeath('shore-1', EPOCH, 7, 1, 1, 5000);
    expect(keptAt('shore-1', EPOCH)?.get(7)).toBe(1);
    const many = Array.from({ length: 3000 }, (_, i) => death({ lineage: i, dead: [i, i + 1, i + 2] }));
    const pages = deathPages(many);
    expect(pages.flat()).toEqual(many);
    for (const p of pages) expect(JSON.stringify(p).length).toBeLessThan(40_000);
  });
});

describe('evolution goes on from who was left', () => {
  const env = { ...defaultEnv(7), land: true };
  const start = (): Checkpoint => {
    let cp = genesisCheckpoint(defaultEnv(7));
    while (cp.lineages.length < 3) cp = stepCheckpoint(cp, defaultEnv(7));
    return cp;
  };

  it('without deaths nothing changes', () => {
    const cp = start();
    expect(stepCheckpoint(cp, env, new Map())).toEqual(stepCheckpoint(cp, env));
  });

  it('a lineage that was killed off never returns, a stable one neither, and the others go on', () => {
    const cp = start();
    const [gone] = cp.lineages;
    gone.stable = true;
    let next = stepCheckpoint(cp, defaultEnv(7), new Map([[gone.id, 0]]));
    expect(next.lineages.length).toBeGreaterThan(0);
    for (let i = 0; i < 50; i++) {
      expect(next.lineages.some((l) => l.id === gone.id)).toBe(false);
      next = stepCheckpoint(next, defaultEnv(7));
    }
  });

  it('a hunted lineage holds less of its place', () => {
    const cp = start();
    const id = cp.lineages.reduce((a, b) => (b.share > a.share ? b : a)).id;
    const share = (c: Checkpoint) => c.lineages.find((l) => l.id === id)?.share ?? 0;
    expect(share(stepCheckpoint(cp, defaultEnv(7), new Map([[id, 300]])))).toBeLessThan(0.5 * share(stepCheckpoint(cp, defaultEnv(7))));
  });

  it('a place where all were killed lies empty for a day, then new life finds it', () => {
    const cp = start();
    const old = new Set(cp.lineages.map((l) => l.id));
    let next = stepCheckpoint(cp, defaultEnv(7), new Map(cp.lineages.map((l) => [l.id, 0])));
    for (let i = 0; i < RESETTLE_EPOCHS; i++) {
      expect(next.lineages).toEqual([]);
      next = stepCheckpoint(next, defaultEnv(7));
    }
    expect(next.lineages).toHaveLength(1);
    expect(old.has(next.lineages[0].id)).toBe(false);
    expect(next.emptySince).toBeUndefined();
  });

  it('two who hunted out of touch and between them killed all of a lineage have ended it', () => {
    const place = { id: 'shore-1', env: defaultEnv(7) };
    const life = new NurseryLife(place.env);
    life.advanceTo(EPOCH, 0, { epochs: Infinity, ticks: Infinity });
    const { cells, count } = life.colony;
    const lineage = cells.lineage[0];
    const ids = [...cells.id.subarray(0, count)].filter((_id, i) => cells.lineage[i] === lineage);
    expect(ids.length).toBeGreaterThan(1);
    const half = ids.length >> 1;
    const mine = death({ lineage, dead: ids.slice(0, half) }), theirs = death({ lineage, dead: ids.slice(half) });
    const counted = (cp: Checkpoint) => keptIn(place, cp, { ticks: Infinity });
    acceptDeaths([mine]);
    expect(counted(life.checkpoint)?.get(lineage)).toBeGreaterThan(0);
    acceptDeaths([theirs]);
    // Never more ticks at once than there is room for.
    const budget = { ticks: 8 };
    expect(keptIn(place, life.checkpoint, budget)).toBeNull();
    expect(budget.ticks).toBe(0);
    expect(counted(life.checkpoint)?.get(lineage)).toBe(0);
    expect(listDeaths()[0].kept).toBe(0);
    expect(stepCheckpoint(life.checkpoint, place.env, counted(life.checkpoint)).lineages.some((l) => l.id === lineage)).toBe(false);
  });

  it('counts again when deaths in an epoch before changed who lived', () => {
    const place = { id: 'shore-1', env: defaultEnv(7) };
    const life = new NurseryLife(place.env);
    life.advanceTo(EPOCH, 0, { epochs: Infinity, ticks: Infinity });
    const { lineage, id } = life.colony.cells;
    for (const i of [0, 1]) acceptDeaths([death({ lineage: lineage[0], dead: [id[i]], kept: 900 })]);
    const all = () => ({ ticks: Infinity });
    keptIn(place, life.checkpoint, all());
    // Done: the same life is not counted twice.
    expect(keptIn(place, life.checkpoint, { ticks: 0 })).toBeTruthy();
    const other = { ...life.checkpoint, lineages: life.checkpoint.lineages.map((l, i) => ({ ...l, share: l.share / (i + 2) })) };
    expect(keptIn(place, other, { ticks: 0 })).toBeNull();
  });

  it('a lone hunter needs no counting', () => {
    recordDeath('shore-1', EPOCH, 7, 1, 2, 3);
    recordDeath('shore-1', EPOCH, 7, 2, 1, 3);
    expect(listDeaths()).toEqual([death({ kept: 333, dead: [1, 2] })]);
  });

  it('a device that hears of it late arrives at the same life as the one that hunted', () => {
    const place = { id: 'shore-1', env: defaultEnv(7) };
    const all = { epochs: Infinity, ticks: Infinity };
    const before = new NurseryLife(place.env);
    before.advanceTo(EPOCH, 0, all);
    const settle = (rt: LifeRuntime) => {
      for (let i = 0; i < 60; i++) {
        const [r] = rt.step({ alive: true, epoch: EPOCH + 2, tick: 3, fraction: 0 }, [place], 0);
        if (r.ready) return r.life;
      }
      throw new Error('never ready');
    };
    clockAt(EPOCH + 2);
    const late = new LifeRuntime(keptIn);
    const stop = onDeaths((site, epoch) => late.relive(site, epoch));
    const unhunted = settle(late).checkpoint;
    for (const l of before.checkpoint.lineages.slice(0, -1)) acceptDeaths([death({ lineage: l.id, kept: 0 })]);
    const caughtUp = settle(late).checkpoint;
    stop();
    expect(caughtUp).toEqual(settle(new LifeRuntime(keptIn)).checkpoint);
    if (before.checkpoint.lineages.length > 1) expect(caughtUp).not.toEqual(unhunted);
  });
});
