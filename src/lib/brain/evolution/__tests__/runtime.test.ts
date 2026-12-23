import { describe, expect, it } from 'vitest';
import { EPOCH_TICKS, GENOME_LENGTH, MAX_DRAWN, MAX_LIFE_SITES } from '../constants';
import { defaultEnv } from '../environment';
import { lifeAt, type NurseryLife } from '../lifecycle';
import {
  CALM_INPUTS, LIFE_BUDGETS, LifeRuntime, RELAX_READINGS, StressGovernor, stressTarget, type LifeLevel,
} from '../runtime';

const nursery = { id: 'n0', env: defaultEnv(21) };
const at = (epoch: number, tick: number) => ({ alive: true, epoch, tick, fraction: 0 });

function cells(life: NurseryLife) {
  const c = life.colony;
  return {
    epoch: c.epoch, tick: c.tick, count: c.count,
    ids: Array.from(c.cells.id.subarray(0, c.count)),
    genome: Array.from(c.cells.genome.subarray(0, c.count * GENOME_LENGTH)),
    energy: Array.from(c.cells.energy.subarray(0, c.count)),
    lineages: life.checkpoint.lineages.map((l) => [l.id, l.speciesId, l.share]),
  };
}

describe('stress governor', () => {
  it('suspends only for a hidden tab', () => {
    expect(stressTarget(CALM_INPUTS)).toBe(0);
    expect(stressTarget({ ...CALM_INPUTS, hidden: true })).toBe(3);
  });

  it('keeps life in sight while other players are connected, and on a struggling browser', () => {
    // `callActive` is true with anyone else in the Brain, so it must never empty the world.
    expect(stressTarget({ ...CALM_INPUTS, callActive: true })).toBe(1);
    const worst = stressTarget({ callActive: true, hidden: false, browser: 'critical', render: 'strained', backlogBytes: 1e9 });
    expect(worst).toBe(2);
    expect(LIFE_BUDGETS[worst].nurseries).toBeGreaterThan(0);
    expect(LIFE_BUDGETS[worst].instances).toBeGreaterThan(0);
  });

  it('reduces step by step with warning, degraded health, render strain and peer backlog', () => {
    expect(stressTarget({ ...CALM_INPUTS, browser: 'warn' })).toBe(1);
    expect(stressTarget({ ...CALM_INPUTS, render: 'stressed' })).toBe(1);
    expect(stressTarget({ ...CALM_INPUTS, backlogBytes: 300_000 })).toBe(1);
    expect(stressTarget({ ...CALM_INPUTS, browser: 'degrade' })).toBe(2);
    expect(stressTarget({ ...CALM_INPUTS, render: 'strained' })).toBe(2);
    expect(stressTarget({ ...CALM_INPUTS, backlogBytes: 2_000_000 })).toBe(2);
    const order: LifeLevel[] = [0, 1, 2, 3];
    for (let i = 1; i < order.length; i++) {
      expect(LIFE_BUDGETS[order[i]].nurseries).toBeLessThanOrEqual(LIFE_BUDGETS[order[i - 1]].nurseries);
      expect(LIFE_BUDGETS[order[i]].instances).toBeLessThan(LIFE_BUDGETS[order[i - 1]].instances);
      expect(LIFE_BUDGETS[order[i]].ticks).toBeLessThan(LIFE_BUDGETS[order[i - 1]].ticks);
    }
    expect(LIFE_BUDGETS[0].instances).toBeLessThanOrEqual(MAX_DRAWN);
    expect(LIFE_BUDGETS[3]).toMatchObject({ nurseries: 0, instances: 0, epochs: 0, ticks: 0 });
  });

  it('stops at once when the tab is hidden and returns slowly, without flicker', () => {
    const g = new StressGovernor();
    expect(g.update(CALM_INPUTS)).toBe(0);
    expect(g.update({ ...CALM_INPUTS, hidden: true })).toBe(3);
    // The tab is back: one level back per run of calm readings.
    for (let i = 0; i < RELAX_READINGS - 1; i++) expect(g.update(CALM_INPUTS)).toBe(3);
    expect(g.update(CALM_INPUTS)).toBe(2);
    for (let i = 0; i < RELAX_READINGS * 2; i++) g.update(CALM_INPUTS);
    expect(g.level).toBe(0);
    // Health that wobbles between calm and warning never bounces life back up.
    g.update({ ...CALM_INPUTS, browser: 'warn' });
    for (let i = 0; i < 40; i++) expect(g.update(i % 2 ? CALM_INPUTS : { ...CALM_INPUTS, browser: 'warn' })).toBe(1);
  });
});

describe('local stress never changes canonical life', () => {
  it('reaches the same descendants whether the device was calm, strained or hidden', () => {
    const target = at(30, 90);
    const truth = cells(lifeAt(nursery.env, 30, 90));

    const calm = new LifeRuntime();
    for (let guard = 0; guard < 5000; guard++) if (calm.step(target, [nursery], 0)[0].ready) break;

    const strained = new LifeRuntime();
    for (let guard = 0; guard < 5000; guard++) if (strained.step(target, [nursery], 2)[0].ready) break;

    // Hidden from epoch 5 to epoch 30: no work at all, then recovery under strain.
    const hidden = new LifeRuntime();
    while (!hidden.step(at(5, 40), [nursery], 0)[0].ready) { /* catch up */ }
    for (let e = 6; e <= 30; e++) expect(hidden.step(at(e, 10), [nursery], 3)).toEqual([]);
    let recovered: NurseryLife | null = null;
    for (let guard = 0; guard < 5000 && !recovered; guard++) {
      const r = hidden.step(target, [nursery], guard % 3 === 0 ? 2 : 1)[0];
      if (r.ready) recovered = r.life;
    }

    expect(cells(calm.step(target, [nursery], 0)[0].life)).toEqual(truth);
    expect(cells(strained.step(target, [nursery], 2)[0].life)).toEqual(truth);
    expect(recovered && cells(recovered)).toEqual(truth);
  });

  it('does no evaluation while suspended, and recovery works on the current epoch only', () => {
    const rt = new LifeRuntime();
    let life: NurseryLife | null = null;
    while (!life) { const r = rt.step(at(2, 30), [nursery], 0)[0]; if (r.ready) life = r.life; }
    const before = { ...life.ops };
    // A long time hidden: 400 epochs pass with nothing done.
    for (let e = 3; e < 403; e += 7) rt.step(at(e, 0), [nursery], 3);
    expect(life.ops).toEqual(before);

    let slices = 0;
    let last = { ...life.ops };
    for (;;) {
      const r = rt.step(at(402, 60), [nursery], 0)[0];
      slices++;
      // Each slice stays inside its operation budget.
      expect(r.life.ops.ticks - last.ticks).toBeLessThanOrEqual(LIFE_BUDGETS[0].ticks);
      expect(r.life.ops.epochSteps - last.epochSteps).toBeLessThanOrEqual(LIFE_BUDGETS[0].epochs);
      last = { ...r.life.ops };
      if (r.ready) break;
      expect(slices).toBeLessThan(1000);
    }
    // 400 missed epochs cost 400 cheap lineage steps and less than one epoch of cell ticks.
    expect(last.epochSteps - before.epochSteps).toBe(400);
    expect(last.ticks - before.ticks).toBe(60);
    expect(last.ticks - before.ticks).toBeLessThan(EPOCH_TICKS);
    expect(last.foundings - before.foundings).toBe(1);
  });

  it('holds a bounded number of colonies and checkpoints', () => {
    const rt = new LifeRuntime();
    const many = Array.from({ length: 20 }, (_, i) => ({ id: `n${i}`, env: defaultEnv(100 + i) }));
    for (let round = 0; round < 20; round++) {
      const wanted = [...many.slice(round), ...many.slice(0, round)];
      for (const level of [0, 1, 2] as LifeLevel[]) {
        const out = rt.step(at(1, 5), wanted, level);
        expect(out.length).toBe(LIFE_BUDGETS[level].nurseries);
        expect(rt.size).toBeLessThanOrEqual(LIFE_BUDGETS[level].nurseries);
        expect(rt.cachedCheckpoints).toBeLessThanOrEqual(MAX_LIFE_SITES);
      }
    }
    rt.release();
    expect(rt.size).toBe(0);
  });
});
