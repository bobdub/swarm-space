import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FISH_EVENT_TTL_MS } from '@/lib/world/natureEventsStore';
import { classify } from '../landmarks';
import { BASE_CELL_ID } from '../lineage';
import {
  ADULT_SPAWNS, HISTORY_SPAWNS, STABLE_SPAWNS, isPondStable, POND_FISH_CAP, POND_GENESIS_S, PondLife, SPAWN_SECONDS,
  pondGenesis, presentFish, replacementId, spawnAt, stepPond, type PondFish,
} from '../pondFishLife';
import { EVOLUTION_STAGES } from '../stages';

const lifeAt = (spawn: number, budget = 1e9) => {
  const l = new PondLife();
  while (!l.advanceTo(spawn, budget));
  return l;
};
/** Pose time in the middle of a spawning. */
const during = (spawn: number) => POND_GENESIS_S + (spawn + 0.5) * SPAWN_SECONDS;
const plain = (fish: readonly PondFish[]) => fish.map((f) => [f.id, f.motherId, f.fatherId, f.sex, f.born, ...f.genome]);

describe('the pond fish descend from the base cell', () => {
  it('start as living things that resemble a fish', () => {
    for (const f of pondGenesis().fish) {
      expect(f.motherId).toBe(BASE_CELL_ID);
      expect(classify(f.derived)).toMatchObject({ nearest: { key: 'fish' }, novel: false });
    }
  });

  it('are a stage of evolution that came from the cell', () => {
    expect(EVOLUTION_STAGES.map((s) => s.key)).toEqual(['cell', 'plant', 'mushroom', 'fish', 'walker', 'bee']);
    for (let i = 1; i < EVOLUTION_STAGES.length; i++) expect(EVOLUTION_STAGES[i].beganAtS).toBeGreaterThanOrEqual(EVOLUTION_STAGES[i - 1].beganAtS);
    expect(EVOLUTION_STAGES.map((s) => s.from)).toEqual([null, 'cell', 'plant', 'cell', 'cell', 'cell']);
  });
});

describe('they breed', () => {
  it('bears every fry to a grown mother and father of the generation before, with genes from both', () => {
    let p = pondGenesis();
    let mixed = 0, births = 0;
    for (let i = 0; i < 300; i++) {
      const next = stepPond(p);
      for (const f of next.fish.filter((x) => x.born === next.spawn)) {
        const m = next.fish.find((x) => x.id === f.motherId)!, d = next.fish.find((x) => x.id === f.fatherId)!;
        expect([m.sex, d.sex]).toEqual(['female', 'male']);
        expect(next.spawn - m.born).toBeGreaterThanOrEqual(ADULT_SPAWNS);
        expect(next.spawn - d.born).toBeGreaterThanOrEqual(ADULT_SPAWNS);
        expect(f.generation).toBe(Math.max(m.generation, d.generation) + 1);
        const near = (a: PondFish, b: PondFish) => f.genome.filter((g, k) => Math.abs(g - a.genome[k]) < Math.abs(g - b.genome[k])).length;
        births++;
        if (near(m, d) > 0 && near(d, m) > 0) mixed++;
      }
      p = next;
    }
    expect(births).toBeGreaterThan(100);
    expect(mixed / births).toBeGreaterThan(0.8);
  });

  it('never dies out, never crowds the pond, and nobody outlives the record of its catch', () => {
    let p = pondGenesis();
    let oldest = 0;
    for (let i = 0; i < 40_000; i++) {
      p = stepPond(p);
      if (p.fish.length < 6 || p.fish.length > POND_FISH_CAP) throw new Error(`${p.fish.length} fish at ${p.spawn}`);
      if (new Set(p.fish.map((f) => f.sex)).size < 2) throw new Error(`one sex left at ${p.spawn}`);
      for (const f of p.fish) oldest = Math.max(oldest, p.spawn - f.born);
    }
    expect(p.births).toBeGreaterThan(1000);
    expect((oldest + 1) * SPAWN_SECONDS * 1000).toBeLessThan(FISH_EVENT_TTL_MS);
    expect(oldest).toBeLessThan(HISTORY_SPAWNS);
  });

  it('become a stable species that keeps its name while they go on breeding', () => {
    let p = pondGenesis();
    while (!isPondStable(p) && p.spawn < STABLE_SPAWNS * 5) p = stepPond(p);
    expect(isPondStable(p)).toBe(true);
    const { speciesId, births } = p;
    for (let i = 0; i < 5000; i++) p = stepPond(p);
    expect(p.speciesId).toBe(speciesId);
    expect(p.births).toBeGreaterThan(births + 500);
  });

  it('gives the same fish however the replay is split, and when the clock is set back', () => {
    const once = lifeAt(500);
    expect(plain(lifeAt(500, 7).now.fish)).toEqual(plain(once.now.fish));
    const back = lifeAt(560);
    while (!back.advanceTo(500, 100));
    expect(plain(back.now.fish)).toEqual(plain(once.now.fish));
  });
});

describe('caught fish are replaced', () => {
  const life = lifeAt(200);
  const long = life.now.fish.find((f) => life.at(195).fish.includes(f))!;

  it('is gone at once, and a fry of two others takes its place at the next spawning', () => {
    const now = presentFish(life, new Map([[long.id, during(200)]]));
    expect(now).toHaveLength(life.now.fish.length - 1);
    expect(now).not.toContain(long);
    const later = presentFish(life, new Map([[long.id, during(196)]]));
    expect(later).toHaveLength(life.now.fish.length);
    const fry = later.find((f) => f.id === replacementId(long.id))!;
    expect(fry).toMatchObject({ born: 197, sex: long.sex });
    expect([fry.motherId, fry.fatherId]).not.toContain(long.id);
  });

  it('can have its replacement caught too', () => {
    const second = replacementId(long.id);
    const caught = new Map([[long.id, during(195)], [second, during(198)]]);
    expect(presentFish(life, caught).some((f) => f.id === replacementId(second) && f.born === 199)).toBe(true);
  });

  it('recovers from being fished empty', () => {
    const all = new Map(life.now.fish.map((f) => [f.id, during(200)]));
    expect(presentFish(life, all)).toHaveLength(0);
    const next = lifeAt(201);
    expect(presentFish(next, all)).toHaveLength(next.now.fish.length);
  });

  it('reads the clock into spawnings', () => {
    expect(spawnAt(POND_GENESIS_S - 5000)).toBe(0);
    expect(spawnAt(during(7))).toBe(7);
  });
});

it('keeps to the kernel’s exact arithmetic', () => {
  const src = readFileSync(join(__dirname, '../pondFishLife.ts'), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
  expect(src).not.toMatch(/Math\.(random|sin|cos|tan|exp|pow|log|tanh|atan2?|hypot|cbrt)\b|Date\.|performance\.|networkNow|getEarthPoseTime/);
  for (const m of src.matchAll(/from '([^']+)'/g)) expect(m[1]).toMatch(/^\.\/(constants|operators|environment|model|lineage)$/);
});
