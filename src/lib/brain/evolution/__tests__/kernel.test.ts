import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  EPOCH_SECONDS, EPOCH_TICKS, FOUNDER_CELLS, GENOME_LENGTH, LIFE_GENESIS_S, MAX_BIRTHS_PER_TICK, MAX_CELLS, MAX_LINEAGES, MIN_AGE_TICKS, SIGMA_MAX, TICK_SECONDS, WAKE_TICKS,
} from '../constants';
import { defaultEnv, type NurseryEnv } from '../environment';
import { classify, LANDMARKS } from '../landmarks';
import {
  NurseryLife, createColony, foundColony, lifeAt, lifeClockAt, stepTick, type Colony, type LifeTrace,
} from '../lifecycle';
import { BASE_CELL_ID, ROOT_SPECIES_ID, genesisCheckpoint, stepCheckpoint, type Checkpoint } from '../lineage';
import { BASE_GENOME, D_EFIS, DERIVED, baseGenome, phenotypeOf } from '../model';
import { curvatureAt, excursion, genomeDistance, maxMutationStep, mutateGenome, sigmaFor } from '../operators';

const env = defaultEnv(7);
const UNBOUNDED = { epochs: Infinity, ticks: Infinity };

/** Everything canonical about a nursery at one moment, as plain data. */
function snapshot(life: NurseryLife) {
  const c = life.colony;
  const n = c.count;
  return {
    epoch: c.epoch,
    tick: c.tick,
    count: n,
    ids: Array.from(c.cells.id.subarray(0, n)),
    lineage: Array.from(c.cells.lineage.subarray(0, n)),
    generation: Array.from(c.cells.generation.subarray(0, n)),
    energy: Array.from(c.cells.energy.subarray(0, n)),
    x: Array.from(c.cells.x.subarray(0, n)),
    genome: Array.from(c.cells.genome.subarray(0, n * GENOME_LENGTH)),
    lineages: life.checkpoint.lineages.map((l) => ({
      id: l.id, parentId: l.parentId, speciesId: l.speciesId, share: l.share, generation: l.generation, genome: Array.from(l.genome),
    })),
  };
}

function fillColony(colony: Colony, e: NurseryEnv, energyFactor: number, age: number): void {
  foundColony(colony, genesisCheckpoint(e), e);
  const c = colony.cells;
  for (let j = 0; j < MAX_CELLS; j++) {
    const from = j % colony.count;
    if (j >= colony.count) {
      c.genome.copyWithin(j * GENOME_LENGTH, from * GENOME_LENGTH, (from + 1) * GENOME_LENGTH);
      c.derived.copyWithin(j * DERIVED, from * DERIVED, (from + 1) * DERIVED);
      c.id[j] = 1000 + j;
      c.lineage[j] = c.lineage[from];
      c.species[j] = c.species[from];
      c.x[j] = ((j % 7) - 3) * 2;
      c.z[j] = ((j % 5) - 2) * 2.5;
    }
    c.energy[j] = c.derived[j * DERIVED + D_EFIS] * energyFactor;
    c.age[j] = age;
    c.dormant[j] = 0;
  }
  colony.count = MAX_CELLS;
}

describe('determinism', () => {
  it('gives identical life for identical seeds and epochs across fresh runs', () => {
    expect(snapshot(lifeAt(env, 40, 77))).toEqual(snapshot(lifeAt(env, 40, 77)));
    expect(snapshot(lifeAt(defaultEnv(8), 40, 77))).not.toEqual(snapshot(lifeAt(env, 40, 77)));
  });

  it('does not depend on how the work is split, on dormancy or on catch-up', () => {
    const whole = snapshot(lifeAt(env, 40, 77));

    // Tiny slices, like a busy device.
    const sliced = new NurseryLife(env);
    let guard = 0;
    while (!sliced.advanceTo(40, 77, { epochs: 3, ticks: 5 })) expect(++guard).toBeLessThan(10_000);
    expect(snapshot(sliced)).toEqual(whole);

    // Watched every tick for two epochs, like a device that never slept.
    const watched = new NurseryLife(env);
    for (let e = 38; e <= 40; e++) {
      const last = e === 40 ? 77 : EPOCH_TICKS - 1;
      for (let t = 0; t <= last; t++) watched.advanceTo(e, t, UNBOUNDED);
    }
    expect(snapshot(watched)).toEqual(whole);

    // Asleep for thirty epochs, then one jump to now.
    const slept = new NurseryLife(env);
    slept.advanceTo(10, 20, UNBOUNDED);
    slept.advanceTo(40, 77, UNBOUNDED);
    expect(snapshot(slept)).toEqual(whole);
  });

  it('reads the shared clock into fixed epochs and ticks', () => {
    expect(lifeClockAt(LIFE_GENESIS_S - 1).alive).toBe(false);
    expect(lifeClockAt(LIFE_GENESIS_S)).toMatchObject({ alive: true, epoch: 0, tick: 0 });
    expect(lifeClockAt(LIFE_GENESIS_S + EPOCH_SECONDS * 12 + TICK_SECONDS * 5.5)).toMatchObject({ epoch: 12, tick: 5, fraction: 0.5 });
  });
});

describe('fission and death', () => {
  it('replaces one parent with two daughters, conserving energy and respecting the minimum age', () => {
    const life = new NurseryLife(env);
    let fissions = 0;
    let deaths = 0;
    const trace: LifeTrace = (ev) => {
      if (ev.type === 'death') { deaths++; return; }
      fissions++;
      expect(ev.energies[0] + ev.energies[1]).toBe(ev.parentEnergy);
      expect(ev.energies[0]).toBe(ev.parentEnergy / 2);
      expect(ev.parentAge).toBeGreaterThanOrEqual(MIN_AGE_TICKS);
      expect(ev.daughters[0]).not.toBe(ev.daughters[1]);
    };
    life.advanceTo(0, 0, UNBOUNDED);
    for (let t = 1; t < EPOCH_TICKS; t++) {
      const before = life.colony.count;
      const f0 = fissions;
      const d0 = deaths;
      life.advanceTo(0, t, UNBOUNDED, trace);
      // Each fission adds exactly one cell (one parent out, two daughters in).
      expect(life.colony.count).toBe(before + (fissions - f0) - (deaths - d0));
      expect(fissions - f0).toBeLessThanOrEqual(MAX_BIRTHS_PER_TICK);
      expect(life.colony.count).toBeLessThanOrEqual(MAX_CELLS);
    }
    expect(fissions).toBeGreaterThan(10);
    expect(deaths).toBeGreaterThan(0);
    // The parent is gone: no daughter keeps its id.
    expect(new Set(life.colony.cells.id.subarray(0, life.colony.count)).size).toBe(life.colony.count);
  });

  it('does not divide without energy', () => {
    const barren: NurseryEnv = { ...defaultEnv(3), latLight: 0, chem: [0, 0, 0, 0, 0, 0] };
    const colony = createColony();
    foundColony(colony, genesisCheckpoint(barren), barren);
    let fissions = 0;
    for (let t = 0; t < 60; t++) stepTick(colony, barren, (ev) => { if (ev.type === 'fission') fissions++; });
    expect(fissions).toBe(0);
    // Nothing to live on but each other: the colony only shrinks.
    expect(colony.count).toBeLessThan(FOUNDER_CELLS);
    expect(colony.deaths).toBeGreaterThan(0);
  });

  it('does not live or divide in a medium it cannot survive', () => {
    const frozen: NurseryEnv = { ...defaultEnv(3), temperature: 0 };
    const colony = createColony();
    foundColony(colony, genesisCheckpoint(frozen), frozen);
    for (let j = 0; j < colony.count; j++) colony.cells.energy[j] = 10;
    const reasons: string[] = [];
    stepTick(colony, frozen, (ev) => reasons.push(ev.type === 'death' ? ev.reason : 'fission'));
    expect(reasons.length).toBeGreaterThan(0);
    expect(reasons.every((r) => r === 'inviable')).toBe(true);
    expect(colony.count).toBe(0);
  });

  it('does not divide at full carrying capacity', () => {
    const colony = createColony();
    fillColony(colony, env, 1.2, 20);
    let fissions = 0;
    stepTick(colony, env, (ev) => { if (ev.type === 'fission') fissions++; });
    expect(fissions).toBe(0);
    expect(colony.count).toBeLessThanOrEqual(MAX_CELLS);
  });

  it('goes dormant under pressure and wakes without a burst of missed births', () => {
    const colony = createColony();
    fillColony(colony, env, 1.2, 20);
    let births = 0;
    const count = (ev: Parameters<LifeTrace>[0]) => { if (ev.type === 'fission') births++; };
    // A long time at full pressure: every cell could have divided many times over.
    for (let t = 0; t < 12; t++) {
      fillColony(colony, env, 1.2, 20 + t);
      stepTick(colony, env, count);
    }
    expect(births).toBe(0);
    expect(Array.from(colony.cells.dormant.subarray(0, colony.count)).every((d) => d >= WAKE_TICKS)).toBe(true);
    // Half the colony is lost at once: room for 24 births.
    colony.count = 20;
    const perTick: number[] = [];
    for (let t = 0; t < 12; t++) {
      const b0 = births;
      stepTick(colony, env, count);
      perTick.push(births - b0);
    }
    // Nobody divides while still waking, and afterwards never more than the cap per tick.
    expect(perTick.slice(0, WAKE_TICKS - 1).every((b) => b === 0)).toBe(true);
    expect(Math.max(...perTick)).toBeLessThanOrEqual(MAX_BIRTHS_PER_TICK);
    expect(colony.count).toBeLessThanOrEqual(MAX_CELLS);
  });
});

describe('mutation', () => {
  it('rises deterministically at curvature excursions and stays bounded', () => {
    expect(curvatureAt(11, 500, 3)).toBe(curvatureAt(11, 500, 3));
    let quiet = -1;
    let spike = -1;
    for (let e = 0; e < 2000 && (quiet < 0 || spike < 0); e++) {
      const x = excursion(curvatureAt(11, e));
      if (x === 0 && quiet < 0) quiet = e;
      if (x > 0.6 && spike < 0) spike = e;
    }
    expect(quiet).toBeGreaterThanOrEqual(0);
    expect(spike).toBeGreaterThanOrEqual(0);
    const g = baseGenome();
    const a = new Float64Array(GENOME_LENGTH);
    const b = new Float64Array(GENOME_LENGTH);
    const sQuiet = sigmaFor(curvatureAt(11, quiet), 0.5);
    const sSpike = sigmaFor(curvatureAt(11, spike), 0.5);
    expect(sSpike).toBeGreaterThan(sQuiet * 3);
    mutateGenome(g, 0, a, 0, sQuiet, 99);
    mutateGenome(g, 0, b, 0, sSpike, 99);
    expect(genomeDistance(b, 0, g, 0)).toBeGreaterThan(genomeDistance(a, 0, g, 0));
    // Same seed, same result.
    const again = new Float64Array(GENOME_LENGTH);
    mutateGenome(g, 0, again, 0, sSpike, 99);
    expect(Array.from(again)).toEqual(Array.from(b));
    // Never past the bound, whatever the curvature or the genes.
    expect(sigmaFor(1, 1)).toBeLessThanOrEqual(SIGMA_MAX);
    for (let seed = 0; seed < 400; seed++) {
      mutateGenome(g, 0, a, 0, SIGMA_MAX, seed);
      for (let i = 0; i < GENOME_LENGTH; i++) {
        expect(Math.abs(a[i] - g[i])).toBeLessThanOrEqual(maxMutationStep(SIGMA_MAX) + 1e-12);
        expect(a[i]).toBeGreaterThanOrEqual(0);
        expect(a[i]).toBeLessThanOrEqual(1);
      }
    }
  });
});

describe('long histories', () => {
  const EPOCHS = 4000;
  let cp: Checkpoint = genesisCheckpoint(env);
  const everSeen = new Set<number>([BASE_CELL_ID]);
  const speciesOf = new Map<number, Set<number>>();
  let maxLineages = 0;
  let allFinite = true;
  let rooted = true;
  let traced = true;
  for (let e = 0; e < EPOCHS; e++) {
    cp = stepCheckpoint(cp, env);
    maxLineages = Math.max(maxLineages, cp.lineages.length);
    let total = 0;
    for (const l of cp.lineages) {
      total += l.share;
      if (l.rootId !== BASE_CELL_ID) rooted = false;
      if (!everSeen.has(l.parentId)) traced = false;
      for (let i = 0; i < GENOME_LENGTH; i++) if (!(l.genome[i] >= 0 && l.genome[i] <= 1)) allFinite = false;
      if (!(l.share > 0 && l.share <= 1) || !Number.isFinite(l.divergence) || !Number.isInteger(l.generation)) allFinite = false;
      const seen = speciesOf.get(l.id) ?? new Set<number>();
      seen.add(l.speciesId);
      speciesOf.set(l.id, seen);
    }
    for (const l of cp.lineages) everSeen.add(l.id);
    if (!(total <= 1 + 1e-9)) allFinite = false;
  }

  it('keeps every vector finite and bounded over thousands of generations', () => {
    expect(allFinite).toBe(true);
    expect(Math.max(...cp.lineages.map((l) => l.generation))).toBeGreaterThan(5000);
    const life = new NurseryLife(env, cp);
    for (let t = 1; t < EPOCH_TICKS; t += 7) {
      life.advanceTo(cp.epoch, t, UNBOUNDED);
      const c = life.colony;
      expect(c.count).toBeLessThanOrEqual(MAX_CELLS);
      for (let i = 0; i < c.count * GENOME_LENGTH; i++) expect(c.cells.genome[i] >= 0 && c.cells.genome[i] <= 1).toBe(true);
      for (let i = 0; i < c.count; i++) expect(Number.isFinite(c.cells.energy[i]) && c.cells.energy[i] >= 0).toBe(true);
    }
  });

  it('never holds more lineages than the cap', () => {
    expect(maxLineages).toBeLessThanOrEqual(MAX_LINEAGES);
    expect(maxLineages).toBeGreaterThan(1);
  });

  it('traces every lineage to the base cell, never to a landmark', () => {
    expect(rooted).toBe(true);
    expect(traced).toBe(true);
    const first = genesisCheckpoint(env).lineages;
    expect(first).toHaveLength(1);
    expect(Array.from(first[0].genome)).toEqual([...BASE_GENOME]);
    expect(first[0].speciesId).toBe(ROOT_SPECIES_ID);
    // The lineage and colony rules do not even read the landmarks.
    for (const f of ['lineage.ts', 'lifecycle.ts', 'model.ts', 'operators.ts']) {
      expect(readFileSync(join(__dirname, '..', f), 'utf8')).not.toMatch(/from '\.\/landmarks'/);
    }
  });

  it('names a new species only after sustained divergence, not every generation', () => {
    expect(cp.speciations).toBeGreaterThan(0);
    expect(cp.speciations).toBeLessThan(EPOCHS / 10);
    // A lineage is renamed at most a handful of times in its whole life.
    for (const seen of speciesOf.values()) expect(seen.size).toBeLessThanOrEqual(4);
  });
});

describe('landmarks', () => {
  it('classifies each known coordinate as itself', () => {
    for (const l of LANDMARKS) {
      const r = classify(l.coord);
      expect(r.nearest.key).toBe(l.key);
      expect(r.distance).toBe(0);
      expect(r.novel).toBe(false);
    }
    expect(LANDMARKS.map((l) => l.key)).toEqual(['tree', 'flower', 'fruit', 'fish', 'shark', 'bee', 'chicken', 'egg', 'dragon']);
  });

  it('leaves viable life outside every basin as novel, and never moves a genome', () => {
    const g = baseGenome();
    const p = phenotypeOf(g, env);
    expect(classify(p).novel).toBe(true);
    expect(classify([0.5, 0.5, 0.05, 0.05, 0.05, 0.5]).novel).toBe(true);
    expect(Array.from(g)).toEqual([...BASE_GENOME]);
    // The base cell really does live here.
    expect(lifeAt(env, 0, 40).colony.count).toBeGreaterThan(0);
  });
});

describe('cost and silence', () => {
  afterEach(() => vi.restoreAllMocks());

  it('costs one lineage step per epoch and at most one epoch of ticks, linear in cells', () => {
    const life = new NurseryLife(env);
    life.advanceTo(3, 10, UNBOUNDED);
    const before = { ...life.ops };
    life.advanceTo(5003, 149, UNBOUNDED);
    expect(life.ops.epochSteps - before.epochSteps).toBe(5000);
    // Missed epochs are not replayed cell by cell.
    expect(life.ops.ticks - before.ticks).toBe(EPOCH_TICKS - 1);
    expect(life.ops.foundings - before.foundings).toBe(1);
    expect(life.ops.cellTicks - before.cellTicks).toBeLessThanOrEqual(MAX_CELLS * (EPOCH_TICKS - 1));
  });

  it('sends nothing and stores nothing while cells feed, divide and die', () => {
    const calls: string[] = [];
    const g = globalThis as Record<string, unknown>;
    for (const name of ['fetch', 'WebSocket', 'BroadcastChannel', 'RTCPeerConnection']) {
      vi.stubGlobal(name, function stub() { calls.push(name); throw new Error(name); });
    }
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { calls.push('localStorage'); });
    if (g.indexedDB) vi.spyOn(g.indexedDB as IDBFactory, 'open').mockImplementation(() => { calls.push('indexedDB'); return {} as IDBOpenDBRequest; });
    vi.spyOn(window, 'postMessage').mockImplementation(() => { calls.push('postMessage'); });
    vi.spyOn(window, 'dispatchEvent').mockImplementation(() => { calls.push('event'); return true; });
    let events = 0;
    const life = new NurseryLife(env);
    for (let e = 200; e < 203; e++) life.advanceTo(e, EPOCH_TICKS - 1, UNBOUNDED, () => { events++; });
    vi.unstubAllGlobals();
    expect(events).toBeGreaterThan(50);
    expect(calls).toEqual([]);
  });

  it('keeps the kernel pure: exact arithmetic only, no clock, no chance, no outside imports', () => {
    const dir = join(__dirname, '..');
    const kernel = ['constants.ts', 'operators.ts', 'environment.ts', 'model.ts', 'landmarks.ts', 'lineage.ts', 'lifecycle.ts', 'traits.ts', 'seasons.ts', 'lifeWorld.ts'];
    for (const f of kernel) {
      const src = readFileSync(join(dir, f), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
      expect(src, f).not.toMatch(/Math\.(random|sin|cos|tan|exp|pow|log|tanh|atan2?|hypot|cbrt)\b/);
      expect(src, f).not.toMatch(/Date\.now|performance\.now|new Date|networkNow|getEarthPoseTime/);
      for (const m of src.matchAll(/from '([^']+)'/g)) expect(m[1], f).toMatch(/^\.\/(constants|operators|environment|model|landmarks|lineage|lifecycle|traits|seasons|lifeWorld)$/);
    }
    // The whole module reaches the network layer only through two read-only probes.
    for (const f of readdirSync(dir).filter((n) => n.endsWith('.ts'))) {
      const src = readFileSync(join(dir, f), 'utf8');
      for (const m of src.matchAll(/from '(@\/lib\/[^']+)'/g)) {
        expect(f).toBe('stressProbes.ts');
        expect(m[1]).toMatch(/^@\/lib\/(guardrails\/browserHealth|p2p\/callActivity|p2p\/peerBacklog)$/);
      }
      // Nothing here imports a transport, the ledger, Infinity's memory or storage.
      for (const m of src.matchAll(/from '([^']+)'/g)) expect(m[1], f).not.toMatch(/gun|ledger|blockchain|infinity|memory|storage|swarmMesh|webrtc/i);
      expect(src, f).not.toMatch(/indexedDB|localStorage|BroadcastChannel|\.broadcast\(|\.send\(/);
    }
  });
});
