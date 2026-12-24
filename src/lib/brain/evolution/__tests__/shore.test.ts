import { describe, expect, it } from 'vitest';
import { EARTH_EPOCH_MS } from '../../earth';
import { groundElevationAt } from '../../groundHeight';
import { getVillageDockSite, travel } from '../../sea/dockSite';
import { LANDING_EPOCH, LANDING_S, LANDING_SHARE, MAX_CELLS, NURSERY_RADIUS_M, SETTLING_EPOCH, SPECIES_MIN_EPOCHS } from '../constants';
import { shoreEnvOf } from '../environment';
import { FIRST_WALKER, findFirstWalker } from '../firstWalker';
import { NurseryLife, lifeAt, lifeClockAt } from '../lifecycle';
import { BASE_CELL_ID, canSettle, genesisCheckpoint, stepCheckpoint } from '../lineage';
import { D_GAMMA, D_HET, D_VIABLE, DERIVED, baseGenome, derive } from '../model';
import { genomeDistance } from '../operators';
import { arcM, bearing, getNurseries } from '../nurseries';
import { hardSeasonAt } from '../seasons';
import { JETTY_CLEAR_M, SHORE_MIN_HEIGHT_M, SHORE_SPACING_M, getFirstShore, getShores, lifeSitesNear } from '../shore';
import { TRAITS, T_EYES, applyTraits, eyeCount } from '../traits';

const walker = Float64Array.from(FIRST_WALKER.genome);
const sea = getNurseries().find((n) => n.id === FIRST_WALKER.nurseryId)!;
const shore = getFirstShore()!;

describe('the first lifeform on land', () => {
  it('is what a full replay of every ocean nursery finds', () => {
    expect(findFirstWalker(getNurseries(), LANDING_EPOCH - 1)).toBeNull();
    expect(findFirstWalker(getNurseries(), LANDING_EPOCH + 100)).toEqual(FIRST_WALKER);
  });

  it('is a living lineage of its nursery, descended from the base cell', () => {
    let cp = genesisCheckpoint(sea.env);
    while (cp.epoch < LANDING_EPOCH) cp = stepCheckpoint(cp, sea.env);
    const l = cp.lineages.find((x) => x.id === FIRST_WALKER.lineageId)!;
    expect(l.rootId).toBe(BASE_CELL_ID);
    expect(Array.from(l.genome)).toEqual(FIRST_WALKER.genome);
    expect(l.viableEpochs).toBeGreaterThanOrEqual(SPECIES_MIN_EPOCHS);
  });

  it('can live in air, which the base cell cannot', () => {
    const d = new Float64Array(DERIVED);
    derive(walker, 0, shore.env, d, 0);
    expect(d[D_VIABLE]).toBeGreaterThan(0);
    derive(baseGenome(), 0, shore.env, d, 0);
    expect(d[D_VIABLE]).toBeLessThanOrEqual(0);
    expect(canSettle(walker, shoreEnvOf(sea.env), LANDING_SHARE)).toBe(true);
    expect(canSettle(baseGenome(), shoreEnvOf(sea.env), LANDING_SHARE)).toBe(false);
  });
});

describe('evolution from the landing on', () => {
  it('puts the landing at its place on the shared clock', () => {
    expect(LANDING_S).toBe((Date.UTC(2026, 11, 23) - EARTH_EPOCH_MS) / 1000);
    expect(lifeClockAt(LANDING_S)).toMatchObject({ alive: true, epoch: LANDING_EPOCH, tick: 0 });
  });

  it('starts from the walker and has nothing ashore before it', () => {
    const cp = genesisCheckpoint(shore.env);
    expect(cp.epoch).toBe(LANDING_EPOCH);
    expect(cp.lineages).toHaveLength(1);
    expect(cp.lineages[0]).toMatchObject({ parentId: FIRST_WALKER.lineageId, rootId: BASE_CELL_ID, speciesId: FIRST_WALKER.speciesId });
    const early = new NurseryLife(shore.env);
    expect(early.advanceTo(LANDING_EPOCH - 1, 10, { epochs: Infinity, ticks: Infinity })).toBe(false);
    expect(early.colony.count).toBe(0);
  });

  it('goes on evolving on land, rarely losing everything, and stays able to walk', () => {
    let cp = genesisCheckpoint(shore.env);
    const d = new Float64Array(DERIVED);
    const fit = (g: Float64Array) => { derive(g, 0, shore.env, d, 0); return d[D_VIABLE] > 0; };
    let unfitLeads = 0;
    let resettled = 0;
    for (let i = 0; i < 2000; i++) {
      cp = stepCheckpoint(cp, shore.env);
      // Everything can die out; then the same walkers settle the shore again.
      if (cp.lineages.length === 1 && cp.lineages[0].bornEpoch === cp.epoch) resettled++;
      expect(cp.lineages.some((l) => fit(l.genome))).toBe(true);
      // A newborn branch may be unfit for land and briefly large; selection removes it.
      if (!fit(cp.lineages.reduce((a, b) => (b.share > a.share ? b : a)).genome)) unfitLeads++;
    }
    expect(unfitLeads).toBeLessThan(200);
    expect(resettled).toBeLessThan(20);
    expect(cp.speciations).toBeGreaterThan(0);
    expect(cp.lineages.length).toBeGreaterThan(1);
  });

  it('walks, and stays within its beach, the same on every device', () => {
    const a = lifeAt(shore.env, LANDING_EPOCH + 18, 120).colony;
    const b = lifeAt(shore.env, LANDING_EPOCH + 18, 120).colony;
    expect(Array.from(a.cells.x)).toEqual(Array.from(b.cells.x));
    expect(a.count).toBeGreaterThan(5);
    expect(a.count).toBeLessThanOrEqual(MAX_CELLS);
    let moved = 0;
    for (let i = 0; i < a.count; i++) {
      expect(Math.hypot(a.cells.x[i], a.cells.z[i])).toBeLessThanOrEqual(NURSERY_RADIUS_M);
      if (Math.hypot(a.cells.vx[i], a.cells.vz[i]) > 0.1) moved++;
    }
    expect(moved).toBeGreaterThan(a.count / 2);
  });
});

describe('the first shore', () => {
  it('is dry ground everywhere a walker can go, by the sea it came from', () => {
    for (let r = 0; r <= NURSERY_RADIUS_M; r += 3) {
      for (let k = 0; k < 24; k++) {
        const p = travel(shore.home, bearing(shore.e1, shore.e2, k, 24), r);
        expect(groundElevationAt(p)).toBeGreaterThan(SHORE_MIN_HEIGHT_M - 0.2);
      }
    }
    expect(arcM(shore.home, sea.home)).toBeLessThan(600);
  });

  it('is offered beside the ocean nurseries, nearest first, and never counted as one', () => {
    expect(lifeSitesNear(shore.home, 50).map((s) => s.id)).toEqual(['shore-first']);
    expect(getNurseries().some((n) => n.id === shore.id)).toBe(false);
    expect(lifeSitesNear(getNurseries().find((n) => n.nearVillage)!.home, 170).some((s) => s.id === shore.id)).toBe(false);
  });
});

describe('all shores', () => {
  const shores = getShores();

  it('are spread over the world, one of them on the village island, clear of the jetty', () => {
    expect(shores.length).toBe(getNurseries().length);
    expect(shores.filter((s) => s.nearVillage)).toHaveLength(1);
    const jetty = getVillageDockSite()!.jettyStart;
    shores.forEach((s, i) => {
      expect(arcM(s.home, jetty)).toBeGreaterThanOrEqual(JETTY_CLEAR_M);
      expect(canSettle(walker, s.env, LANDING_SHARE)).toBe(true);
      expect(s.env.founder!.epoch).toBeGreaterThanOrEqual(LANDING_EPOCH);
      for (let j = 0; j < i; j++) expect(arcM(s.home, shores[j].home)).toBeGreaterThanOrEqual(SHORE_SPACING_M);
    });
  });

  it('turn species over quickly in the first days: new ones arise, most die out, several live at once', () => {
    for (const s of shores.slice(0, 3)) {
      let cp = genesisCheckpoint(s.env);
      let living = 0;
      let outOfRange = 0;
      const N = SETTLING_EPOCH - cp.epoch;
      for (let i = 0; i < N; i++) {
        cp = stepCheckpoint(cp, s.env);
        living += new Set(cp.lineages.map((l) => l.speciesId)).size;
        // Counted, then asserted once: an expect per value is most of the run time.
        for (const l of cp.lineages) for (let t = 0; t < TRAITS; t++) if (!(l.traits[t] >= 0 && l.traits[t] <= 1)) outOfRange++;
      }
      expect(outOfRange).toBe(0);
      expect(living / N).toBeGreaterThan(2);
      expect(cp.speciations).toBeGreaterThan(N / 15);
      expect(cp.lostSpecies).toBeGreaterThan(cp.speciations / 2);
    }
  });

  it('grow apart in their looks, though all began with the same walker', () => {
    const top = shores.map((s) => {
      let cp = genesisCheckpoint(s.env);
      for (let i = 0; i < 400; i++) cp = stepCheckpoint(cp, s.env);
      return cp.lineages.reduce((a, b) => (b.share > a.share ? b : a)).traits;
    });
    for (let i = 0; i < top.length; i++) {
      for (let j = 0; j < i; j++) expect(genomeDistance(top[i], 0, top[j], 0)).toBeGreaterThan(0.1);
    }
  });

  it('have hard seasons now and then, never at sea', () => {
    let hard = 0;
    for (let e = 0; e < 2000; e++) {
      if (hardSeasonAt(shore.env, e)) hard++;
      expect(hardSeasonAt(sea.env, e)).toBeNull();
    }
    expect(hard).toBeGreaterThan(80);
    expect(hard).toBeLessThan(260);
  });
});

describe('looks', () => {
  it('count on land and only on land', () => {
    const blind = Float64Array.from(FIRST_WALKER.traits);
    blind[T_EYES] = 0;
    const row = (t: Float64Array, land: boolean) => {
      const e = land ? shore.env : sea.env;
      const d = new Float64Array(DERIVED);
      derive(walker, 0, e, d, 0);
      applyTraits(t, 0, e, d, 0);
      return d;
    };
    const seeing = Float64Array.from(FIRST_WALKER.traits);
    // Eyes find more to eat and cost energy.
    expect(row(seeing, true)[D_HET]).toBeGreaterThan(row(blind, true)[D_HET]);
    expect(row(seeing, true)[D_GAMMA]).toBeGreaterThan(row(blind, true)[D_GAMMA]);
    expect(Array.from(row(seeing, false))).toEqual(Array.from(row(blind, false)));
  });

  it('gave the first walker two eyes', () => {
    expect(eyeCount(FIRST_WALKER.traits)).toBe(2);
  });
});
