import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  BEE_GENESIS_S, BEE_STABLE_DAYS, BeeLife, MAX_COLONIES, VILLAGE_SITE, beeDayAt, beeDayStart, beeGenesis,
  founderQueenGenome, isBeeSpeciesStable, raiseQueen, stepBees, type BeeGround, type BeePopulation,
} from '../beeLife';
import { defaultEnv } from '../environment';
import { classify } from '../landmarks';

/** A ring of 60 places, each reaching three to either side; the village reaches the first six. */
const ground: BeeGround = {
  place: (s) => ({ env: { ...defaultEnv(s + 2), land: true }, forage: 1 }),
  near: (s) => (s === VILLAGE_SITE ? [0, 1, 2, 3, 4, 5] : [-3, -2, -1, 1, 2, 3].map((k) => (s + k + 60) % 60)),
};
const plain = (p: BeePopulation) => p.colonies.map((c) => [c.id, c.site, c.parentId, c.founded, c.vigour, c.queen.id, c.queen.speciesId, ...c.queen.genome, ...c.queen.looks]);
const run = (days: number) => { const l = new BeeLife(ground); while (!l.advanceTo(days, 1000)); return l.now; };

describe('the first queen', () => {
  it('starts at the bee landmark, in the village', () => {
    const { colonies } = beeGenesis(ground);
    expect(colonies).toHaveLength(1);
    expect(colonies[0]).toMatchObject({ site: VILLAGE_SITE, queen: { generation: 0, motherId: 0 } });
    expect(classify(colonies[0].queen.derived)).toMatchObject({ nearest: { key: 'bee' }, novel: false });
  });
});

describe('queens', () => {
  it('spread: every new hive is founded by a daughter of a living queen, in a free place in reach of her', () => {
    let p = beeGenesis(ground);
    let founded = 0;
    for (let i = 0; i < 300; i++) {
      const next = stepBees(p, ground);
      for (const c of next.colonies.filter((x) => x.founded === next.day)) {
        founded++;
        const mother = next.colonies.find((x) => x.id === c.parentId)!;
        expect(mother.site).toBe(c.parentSite);
        expect(c.queen.motherId).toBe(mother.queen.id);
        expect(c.queen.generation).toBe(mother.queen.generation + 1);
        expect(ground.near(mother.site, false)).toContain(c.site);
      }
      expect(new Set(next.colonies.map((c) => c.site)).size).toBe(next.colonies.length);
      expect(next.colonies.length).toBeLessThanOrEqual(MAX_COLONIES);
      p = next;
    }
    expect(founded).toBeGreaterThan(20);
    expect(p.losses).toBeGreaterThan(0);
  });

  it('are succeeded by a daughter, and the village colony is never lost', () => {
    let p = beeGenesis(ground);
    const reigns = new Set<number>();
    for (let i = 0; i < 400; i++) {
      p = stepBees(p, ground);
      const home = p.colonies.find((c) => c.site === VILLAGE_SITE)!;
      expect(home).toBeDefined();
      reigns.add(home.queen.id);
    }
    expect(reigns.size).toBeGreaterThan(10);
  });

  it('change over the generations, until their species is stable', () => {
    const p = run(1500);
    expect(p.speciations).toBeGreaterThan(0);
    const start = founderQueenGenome();
    for (const c of p.colonies) expect(Array.from(c.queen.genome)).not.toEqual(Array.from(start));
    const mother = p.colonies[0].queen;
    const change = (day: number) => {
      const d = raiseQueen(mother, mother, 77, day, defaultEnv());
      return Math.max(...d.genome.map((g, i) => Math.abs(g - mother.genome[i])));
    };
    const early = mother.speciesSince + BEE_STABLE_DAYS - 1;
    expect([isBeeSpeciesStable(mother, early), isBeeSpeciesStable(mother, early + 1)]).toEqual([false, true]);
    expect(change(early + 1)).toBeLessThan(change(early) / 5);
  });
});

describe('every device has the same bees', () => {
  it('whenever it joins, and however it catches up', () => {
    const slow = new BeeLife(ground);
    while (!slow.advanceTo(200, 7));
    expect(plain(slow.now)).toEqual(plain(run(200)));
    slow.advanceTo(150, 1000);
    expect(plain(slow.now)).toEqual(plain(run(150)));
  });

  it('by the shared clock alone', () => {
    expect([beeDayAt(BEE_GENESIS_S - 1), beeDayAt(BEE_GENESIS_S), beeDayAt(beeDayStart(9) + 1)]).toEqual([-1, 0, 9]);
    const src = readFileSync(join(__dirname, '../beeLife.ts'), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, '');
    expect(src).not.toMatch(/Math\.(random|sin|cos|tan|exp|pow|log|cbrt|hypot|a?cos|atan2)|Date|performance/);
    for (const m of src.matchAll(/from '([^']+)'/g)) expect(m[1]).toMatch(/^\.\/[a-z]+$/i);
  });
});
