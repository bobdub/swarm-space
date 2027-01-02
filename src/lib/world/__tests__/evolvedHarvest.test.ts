/**
 * Working evolved life: which lineages may be touched, which tool takes what
 * from which kin, and that what is killed is dead for everyone.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const toastFns = vi.hoisted(() => ({ message: vi.fn(), success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast: toastFns }));
const self = vi.hoisted(() => ({ pos: [0, 0, 0] as [number, number, number] }));
vi.mock('@/lib/brain/uqrcPhysics', () => ({
  getBrainPhysics: () => ({
    pitOf: () => null,
    getBody: () => ({ pos: self.pos }), getIntent: () => undefined, sampleSwingAt: () => ({ intensity: 0.1, curvatureLoad: 0 }),
  }),
}));
vi.mock('@/lib/world/swingFxBus', () => ({ emitImpactFx: vi.fn(), emitSwingFx: vi.fn() }));
const land = vi.hoisted(() => ({ ok: true }));
vi.mock('@/lib/world/landPermissions', () => ({ canBuildAtWorldPoint: () => ({ ok: land.ok, reason: 'Not your land.' }) }));
const harvest = vi.hoisted(() => vi.fn());
vi.mock('@/lib/world/playerHarvest', () => ({ recordPlayerHarvest: harvest }));
const nest = vi.hoisted(() => vi.fn(() => false));
vi.mock('@/lib/world/henHunting', () => ({ tryCatchNearbyHen: () => false, tryTakeNestEgg: nest }));

import { EARTH_RADIUS, getEarthPose, quatRotate, setEarthPoseTime, type Vec3 } from '@/lib/brain/earth';
import { groundElevationAt } from '@/lib/brain/groundHeight';
import { EPOCH_SECONDS, LAND_SPECIES_MIN_EPOCHS, LIFE_GENESIS_S, SPECIES_MIN_EPOCHS } from '@/lib/brain/evolution/constants';
import { defaultEnv, type NurseryEnv } from '@/lib/brain/evolution/environment';
import { bodyKin, isSettled, settledKin, type KinKey } from '@/lib/brain/evolution/kin';
import { LANDMARKS, classify } from '@/lib/brain/evolution/landmarks';
import { NurseryLife } from '@/lib/brain/evolution/lifecycle';
import { D_PHENO, DERIVED, phenotypeOf } from '@/lib/brain/evolution/model';
import { hash32, u01 } from '@/lib/brain/evolution/operators';
import type { Nursery } from '@/lib/brain/evolution/nurseries';
import { HITS_TO_FELL } from '@/lib/world/treeChopStore';
import { listDrops } from '@/lib/world/worldDropsStore';
import { WOOD_PER_TREE, applyToolToTarget } from '@/lib/world/toolActions';
import {
  DRAGON_LEASH_M, _resetEvolvedHarvestForTest, evolvedFishNear, evolvedOnRay, evolvedStillThere, hookableEvolvedShark, isTaken, landEvolvedFish,
  landEvolvedShark, leanOf, publishLife, followLife, setPrey, stepHunt, strandedCatch, tryDragonKinStrike,
} from '@/lib/world/evolvedHarvest';

import { _resetSpeciesNamesForTest, listDiscoveries, mergeSpeciesName } from '@/lib/world/speciesNamesStore';
import { groundToScene } from '@/lib/brain/worldGround';
import { PLANETS, type PlanetId } from '@/lib/brain/planets';
import { PLANET_LIFE } from '@/lib/brain/evolution/planetSites';
import { acceptDeaths, attachDeathsGossip, earthEpoch, keptAt, keptIn, type Deaths } from '@/lib/world/evolvedDeaths';
import { evolvedTakes } from '@/lib/world/evolvedTakes';
import { clickEvolved } from '@/lib/world/speciesDiscovery';

const AXE = 'tool_axe_stone', KNIFE = 'tool_knife_stone', BUCKET = 'tool_bucket_wood', SHOVEL = 'tool_shovel_stone';
const EPOCH = 4400;
const HOME: Vec3 = [0.6, 0.64, 0.48];
const E1: Vec3 = [0.8, -0.48, -0.36];
const E2: Vec3 = [0, 0.6, -0.8];
const SHORE: NurseryEnv = { ...defaultEnv(7), land: true };

/** A genome whose closest kin is `key` in `env`, by blind search. */
const found = new Map<string, Float64Array>();
function genomeOf(key: KinKey, env: NurseryEnv): Float64Array {
  const memo = `${key}${env.land}`;
  for (let i = 0; !found.has(memo) && i < 400_000; i++) {
    const g = Float64Array.from({ length: 16 }, (_, k) => {
      const u = u01(hash32(i, k, 5));
      return u < 0.3 ? 0 : u > 0.7 ? 1 : (u - 0.3) / 0.4;
    });
    if (classify(phenotypeOf(g, env)).nearest.key === key) found.set(memo, g);
  }
  return found.get(memo)!;
}

/** One place with `bodies` cells of one lineage of that kin, all at its middle. */
function place(key: KinKey, { env = SHORE, viable = 9, bodies = 3, epoch = EPOCH, id = 'shore-test', on = undefined as PlanetId | undefined } = {}) {
  const life = new NurseryLife(env);
  const genome = genomeOf(key, env);
  life.checkpoint.epoch = epoch;
  life.checkpoint.lineages = [{ ...life.checkpoint.lineages[0], id: 77, genome, viableEpochs: viable }];
  life.advanceTo(epoch, 0, { epochs: 0, ticks: 0 });
  const c = life.colony;
  c.count = bodies;
  for (let i = 0; i < bodies; i++) { c.cells.x[i] = i * 0.2; c.cells.z[i] = 0; c.cells.age[i] = 50; }
  const nursery: Nursery = { id, home: HOME, e1: E1, e2: E2, env, nearVillage: false, ...(on && { on: { id: on, radius: PLANETS[on].radius, groundAt: PLANETS[on].globe.groundAt, water: 0 } }) };
  publishLife([{ nursery, life, ready: true }], earthEpoch(epoch, env.world), 0, 96);
  return { life, nursery };
}

function standAt(n: Vec3, height = groundElevationAt(n)): void {
  const pose = getEarthPose();
  const r = EARTH_RADIUS + height + 0.9;
  const w = quatRotate(pose.spinQuat, [n[0] * r, n[1] * r, n[2] * r]);
  self.pos = [pose.center[0] + w[0], pose.center[1] + w[1], pose.center[2] + w[2]];
}
const swing = (tool: string) => applyToolToTarget(tool, null, 'me');

const clockAt = (epoch: number) => setEarthPoseTime(LIFE_GENESIS_S + (epoch + 0.5) * EPOCH_SECONDS);
beforeEach(() => {
  // The epochs played here are the next to it.
  clockAt(EPOCH + 1);
  _resetEvolvedHarvestForTest();
  _resetSpeciesNamesForTest();
  Object.values(toastFns).forEach((f) => f.mockClear());
  harvest.mockClear();
  nest.mockClear();
  land.ok = true;
  standAt(HOME);
});

describe('who may be touched', () => {
  it('settles after four viable epochs in water, and the land threshold ashore', () => {
    expect(SPECIES_MIN_EPOCHS).toBe(4);
    expect(isSettled({ viableEpochs: 3 }, {})).toBe(false);
    expect(isSettled({ viableEpochs: 4 }, {})).toBe(true);
    expect(isSettled({ viableEpochs: LAND_SPECIES_MIN_EPOCHS - 1 }, { land: true })).toBe(false);
    expect(isSettled({ viableEpochs: LAND_SPECIES_MIN_EPOCHS }, { land: true })).toBe(true);
  });

  it('a novel form counts as its nearest kin', () => {
    const { life, nursery } = place('chicken');
    const p = phenotypeOf(life.checkpoint.lineages[0].genome, nursery.env);
    expect(settledKin(life.checkpoint, nursery.env).get(77)).toBe('chicken');
    const novel = LANDMARKS.map((l) => genomeOf(l.key as KinKey, SHORE)).filter((g) => classify(phenotypeOf(g, SHORE)).novel);
    expect(novel.length).toBeGreaterThan(0);
    expect(classify(p).nearest.key).toBe('chicken');
  });

  it('however young its kind, and a mutated body as what it has become', async () => {
    place('chicken', { viable: 0 });
    for (let i = 0; i < 4; i++) await swing(KNIFE);
    expect(harvest.mock.calls).toEqual(Array(3).fill(['chicken', 1]));

    harvest.mockClear();
    const { life, nursery } = place('chicken', { bodies: 1, id: 'other-shore' });
    life.colony.cells.derived.set(phenotypeOf(genomeOf('egg', SHORE), SHORE), D_PHENO);
    expect(bodyKin(life.checkpoint, nursery.env, 77, life.colony.cells.derived, 0)).toBe('egg');
    await swing(KNIFE);
    expect(harvest).not.toHaveBeenCalled();
    await swing(BUCKET);
    expect(harvest.mock.calls).toEqual([['egg', 1]]);
  });

  it('only a settled lineage has dragons: what merely looks like one can be caught, and hunts nobody', () => {
    const { life, nursery } = place('dragon', { viable: 0, bodies: 1 });
    expect(bodyKin(life.checkpoint, nursery.env, 77, life.colony.cells.derived, 0)).not.toBe('dragon');
    setPrey({ n: HOME, swimming: false, height: groundElevationAt(HOME) });
    expect(tryDragonKinStrike(0)).toBe(false);
  });

  it('gathers whatever is rooted with a bucket, whichever animal its numbers resemble', async () => {
    const meadow: NurseryEnv = { ...SHORE, rooted: true };
    const fed: number[] = [];
    for (const key of ['chicken', 'fish', 'egg', 'bee', 'shark'] as const) {
      const { life } = place(key, { env: meadow, bodies: 1, id: `meadow-${key}` });
      const c = life.colony.cells;
      const makes = c.derived[D_PHENO + 1];
      harvest.mockClear();
      await swing(KNIFE);
      expect(harvest).not.toHaveBeenCalled();
      await swing(BUCKET);
      expect(harvest, key).toHaveBeenCalledTimes(1);
      expect(['food', 'fibre'], key).toContain(harvest.mock.calls[0][0]);
      if (makes < 0.5) { fed.push(makes); expect(harvest).toHaveBeenCalledWith('food', 1); }
    }
    expect(fed.length).toBeGreaterThan(0);
  });

  it('breaking a bees\' home leaves those of the lineage that are bees no more', async () => {
    const { life } = place('bee');
    const c = life.colony.cells;
    c.derived.set(phenotypeOf(genomeOf('chicken', SHORE), SHORE), 2 * DERIVED + D_PHENO);
    await swing(SHOVEL);
    expect([0, 1, 2].map((i) => isTaken('shore-test', c.id[i]))).toEqual([true, true, false]);
  });
});

describe('closest-kin rules', () => {
  it.each([
    ['flower', BUCKET, 'fibre', 1], ['fruit', BUCKET, 'food', 1], ['egg', BUCKET, 'egg', 1], ['chicken', KNIFE, 'chicken', 1],
  ] as const)('%s: the right tool takes it', async (kin, tool, kind, qty) => {
    const { life } = place(kin);
    for (const wrong of [AXE, SHOVEL, tool === BUCKET ? KNIFE : BUCKET]) await swing(wrong);
    expect(harvest).not.toHaveBeenCalled();
    expect(await swing(tool)).toBe(true);
    expect(harvest).toHaveBeenCalledWith(kind, qty);
    expect(isTaken('shore-test', life.colony.cells.id[0])).toBe(true);
    // Every one of them can be taken, each once, and all are back with the next epoch.
    for (let i = 0; i < 5; i++) await swing(tool);
    expect(harvest).toHaveBeenCalledTimes(3);
    place(kin, { epoch: EPOCH + 1 });
    await swing(tool);
    expect(harvest).toHaveBeenCalledTimes(4);
  });

  it('tree: a bucket picks ripe fruit and leaves it standing, an axe brings it down for wood', async () => {
    const { life } = place('tree', { bodies: 1 });
    life.colony.cells.age[0] = 1;
    await swing(BUCKET);
    expect(harvest).not.toHaveBeenCalled();
    life.colony.cells.age[0] = 50;
    await swing(BUCKET);
    await swing(BUCKET);
    expect(harvest.mock.calls).toEqual([['food', 3]]);
    expect(isTaken('shore-test', life.colony.cells.id[0])).toBe(false);
    land.ok = false;
    for (let i = 0; i < HITS_TO_FELL; i++) await swing(AXE);
    expect(harvest).toHaveBeenCalledTimes(1);
    land.ok = true;
    for (let i = 0; i < HITS_TO_FELL; i++) await swing(AXE);
    expect(harvest.mock.calls[1]).toEqual(['wood', WOOD_PER_TREE]);
    expect(isTaken('shore-test', life.colony.cells.id[0])).toBe(true);
  });

  it('trees: each bears its own fruit once and can be felled, and a picked one\'s seedling bears its own', async () => {
    const { life } = place('tree', { bodies: 2 });
    const [first, second] = life.colony.cells.id;
    for (let i = 0; i < 4; i++) await swing(BUCKET);
    expect(harvest.mock.calls).toEqual([['food', 3], ['food', 3]]);
    expect(String(toastFns.message.mock.calls.at(-1)?.[1]?.description)).toMatch(/bear again/);
    // It divides: the one that stays is the picked tree, the other a new one.
    followLife('shore-test', { type: 'fission', parentId: first, parentEnergy: 1, parentAge: 50, daughters: [11, 12], energies: [0.5, 0.5] });
    life.colony.cells.id.set([11, 12]);
    for (let i = 0; i < 3; i++) await swing(BUCKET);
    expect(harvest).toHaveBeenCalledTimes(3);
    life.colony.cells.id.set([first, second]);
    for (let i = 0; i < 2 * HITS_TO_FELL; i++) await swing(AXE);
    expect(harvest.mock.calls.slice(3)).toEqual([['wood', WOOD_PER_TREE], ['wood', WOOD_PER_TREE]]);
  });

  it('bee: a bucket takes honey and leaves them, any other tool breaks their home for no honey', async () => {
    const { life } = place('bee');
    await swing(BUCKET);
    // One home, however many bees are out: its comb is emptied once.
    await swing(BUCKET);
    expect(harvest.mock.calls).toEqual([['honey', 3]]);
    const ids = [...life.colony.cells.id.subarray(0, 3)];
    expect(ids.some((id) => isTaken('shore-test', id))).toBe(false);
    await swing(SHOVEL);
    expect(ids.every((id) => isTaken('shore-test', id))).toBe(true);
    expect(harvest).toHaveBeenCalledTimes(1);
  });

  it('fish and shark: only on a line, in their own water or ashore', async () => {
    const sea = { env: { ...defaultEnv(7) }, id: 'nursery-test' };
    const fish = place('fish', sea);
    for (const tool of [AXE, KNIFE, BUCKET, SHOVEL]) await swing(tool);
    expect(harvest).not.toHaveBeenCalled();
    expect(evolvedFishNear(HOME)).toBe(true);
    expect(hookableEvolvedShark(HOME)).toBeNull();
    for (let i = 0; i < 3; i++) {
      expect(evolvedFishNear(HOME)).toBe(true);
      landEvolvedFish(HOME);
      expect(isTaken('nursery-test', fish.life.colony.cells.id[i])).toBe(true);
    }
    expect(evolvedFishNear(HOME)).toBe(false);

    place('shark', { ...sea, epoch: EPOCH + 1 });
    const ref = hookableEvolvedShark(HOME)!;
    expect(evolvedStillThere(ref, HOME)).toBe(true);
    for (let i = 0; i < 3; i++) expect(landEvolvedShark(ref, HOME)).not.toBeNull();
    expect(evolvedStillThere(ref, HOME)).toBe(false);

    place('fish', { epoch: EPOCH + 2 });
    expect(evolvedFishNear(HOME)).toBe(false);
    const from: Vec3 = HOME.map((v, a) => v - (E1[a] * 4) / EARTH_RADIUS) as Vec3;
    expect(strandedCatch(from, E1, 8)).toMatchObject({ kin: 'fish' });
    expect(strandedCatch(from, E1.map((v) => -v) as Vec3, 8)).toBeNull();
  });

  it('nest eggs: only a bucket collects them', async () => {
    for (const tool of [AXE, KNIFE, SHOVEL]) await swing(tool);
    expect(nest).not.toHaveBeenCalled();
    await swing(BUCKET);
    expect(nest).toHaveBeenCalledTimes(1);
  });
});

describe('on the beach, with the sand picked', () => {
  const onSand = (tool: string) => {
    const [x, y, z] = self.pos;
    return applyToolToTarget(tool, { kind: 'surface', id: 's', label: 'Beach', surfaceKind: 'water', point: [x, y, z] }, 'me');
  };
  const said = () => String(toastFns.message.mock.calls.at(-1)?.[1]?.description);

  it('a tap on the ground behind a creature still works the creature', async () => {
    place('chicken');
    await onSand(KNIFE);
    expect(harvest).toHaveBeenCalledWith('chicken', 1);
  });

  it('the wrong tool is told the right one, never that it cannot gather water', async () => {
    for (const [kin, tool, words] of [['chicken', BUCKET, /Stone Knife/], ['egg', KNIFE, /Bucket/], ['fish', KNIFE, /Fishing Rod/], ['dragon', KNIFE, /Run/]] as const) {
      place(kin);
      await onSand(tool);
      expect(said()).toMatch(words);
      expect(said()).not.toMatch(/water/);
    }
    expect(harvest).not.toHaveBeenCalled();
  });
});

describe('meeting a species', () => {
  /** A click ray from eye height a few metres off, at `up` metres over the ground at HOME. */
  function clickAt(up: number, aside = 0) {
    const h = EARTH_RADIUS + groundElevationAt(HOME);
    const from = HOME.map((v, a) => v * (h + 1.7) + E1[a] * -6) as Vec3;
    const to = HOME.map((v, a) => v * (h + up) + E2[a] * aside) as Vec3;
    const d = to.map((v, a) => v - from[a]);
    const l = Math.hypot(...d);
    return evolvedOnRay(from, d.map((v) => v / l) as Vec3);
  }

  it('a click finds the body under it, settled or not, and nothing beside it', () => {
    const { life } = place('chicken', { bodies: 1 });
    const hit = clickAt(0.4);
    expect(hit?.body).toMatchObject({ id: life.colony.cells.id[0], speciesId: life.colony.cells.species[0] });
    expect(hit?.distance).toBeGreaterThan(5);
    expect(clickAt(0.4, 3)).toBeNull();
    expect(clickAt(4)).toBeNull();
    place('chicken', { bodies: 1, viable: 0 });
    expect(clickAt(0.4)?.body.kin).toBe('chicken');
  });

  it('is entered once with what was seen, and said', () => {
    const { life } = place('chicken', { bodies: 1 });
    const { body } = clickAt(0.4)!;
    clickEvolved(body);
    const [entry] = listDiscoveries();
    expect(entry).toMatchObject({ speciesId: life.colony.cells.species[0], rooted: false });
    expect(entry.elements.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 6);
    expect(toastFns.success).toHaveBeenCalledWith('Discovered: Unknown species', { id: 'species-discovered' });
    clickEvolved(body);
    expect(listDiscoveries()).toHaveLength(1);
    expect(toastFns.success).toHaveBeenCalledTimes(1);
    expect(toastFns.message).toHaveBeenLastCalledWith('Unknown species', expect.anything());
  });

  it('a catch says the species, never its closest kin, and enters it', async () => {
    const all = () => JSON.stringify([...toastFns.success.mock.calls, ...toastFns.message.mock.calls]);
    for (const [kin, tool, word] of [['chicken', KNIFE, /chicken/i], ['egg', BUCKET, /egg/i], ['flower', BUCKET, /flower/i],
      ['bee', SHOVEL, /\bbee/i], ['tree', AXE, /\btree/i]] as const) {
      Object.values(toastFns).forEach((f) => f.mockClear());
      _resetSpeciesNamesForTest();
      place(kin, { id: `place-${kin}` });
      for (let i = 0; i < (kin === 'tree' ? HITS_TO_FELL : 1); i++) await swing(tool);
      expect(listDiscoveries()).toHaveLength(1);
      const swings = all().replace(/"id":"[^"]*"/g, '');
      expect(swings).toMatch(/Unknown species/);
      expect(swings).not.toMatch(word);
    }
    const { life } = place('chicken', { id: 'named-place' });
    const at = Date.UTC(2027, 0, 1);
    mergeSpeciesName({ speciesId: life.colony.cells.species[0], name: 'Glimfoot', namedBy: 'ann', namedAt: at }, at);
    await swing(KNIFE);
    expect(toastFns.success.mock.calls.at(-1)?.[1]?.description).toBe('Caught Glimfoot · +1 to your bag.');
  });
});

describe('dragon-kin', () => {
  it('are no prey, and hunt a player in sight, who can outrun the leash', async () => {
    const { life } = place('dragon', { bodies: 1 });
    for (const tool of [AXE, KNIFE, BUCKET, SHOVEL]) await swing(tool);
    expect(harvest).not.toHaveBeenCalled();
    const at = (m: number): Vec3 => HOME.map((v, a) => v + (E1[a] * m) / EARTH_RADIUS) as Vec3;
    const id = life.colony.cells.id[0];
    const height = groundElevationAt(HOME);
    setPrey({ n: at(8), swimming: false, height });
    expect(tryDragonKinStrike(0)).toBe(false);
    for (let i = 0; i < 40; i++) stepHunt(0.1, 0);
    expect(leanOf('shore-test', id)!.x).toBeGreaterThan(6);
    expect(tryDragonKinStrike(1)).toBe(true);
    expect(tryDragonKinStrike(2)).toBe(false);
    // Fed for now: it walks home, and comes again once it has rested.
    for (let i = 0; i < 60; i++) stepHunt(0.1, 3);
    expect(leanOf('shore-test', id)).toBeUndefined();
    setPrey({ n: at(DRAGON_LEASH_M + 1.8), swimming: false, height });
    for (let i = 0; i < 80; i++) stepHunt(0.1, 60);
    expect(leanOf('shore-test', id)!.x).toBeLessThanOrEqual(DRAGON_LEASH_M + 1e-6);
    expect(tryDragonKinStrike(61)).toBe(false);
    // A ghost, or a swimmer off its beach, is left alone.
    setPrey({ n: HOME, swimming: true, height });
    expect(tryDragonKinStrike(62)).toBe(false);
    setPrey(null);
    expect(tryDragonKinStrike(63)).toBe(false);
  });
});

describe('who else knows', () => {
  it('a death is told to every peer, and touches nothing of the colony at once', async () => {
    const { life } = place('chicken');
    const told: Deaths[] = [];
    attachDeathsGossip((r) => told.push(...r));
    const before = JSON.stringify([life.checkpoint, life.colony.count, [...life.colony.cells.id], [...life.colony.cells.genome]]);
    await swing(KNIFE);
    attachDeathsGossip(null);
    expect(told).toEqual([{ site: 'shore-test', epoch: EPOCH, lineage: 77, kept: 666, dead: [life.colony.cells.id[0]] }]);
    expect(JSON.stringify([life.checkpoint, life.colony.count, [...life.colony.cells.id], [...life.colony.cells.genome]])).toBe(before);
    expect(listDrops()).toHaveLength(0);
  });

  it('what another player killed is dead here too, with all that comes of it', async () => {
    const { life } = place('chicken', { bodies: 1 });
    const id = life.colony.cells.id[0];
    acceptDeaths([{ site: 'shore-test', epoch: EPOCH, lineage: 77, kept: 0, dead: [id] }]);
    followLife('shore-test', { type: 'fission', parentId: id, parentEnergy: 1, parentAge: 9, daughters: [11, 12], energies: [0.5, 0.5] });
    expect([id, 11, 12].every((x) => isTaken('shore-test', x))).toBe(true);
    await swing(KNIFE);
    expect(harvest).not.toHaveBeenCalled();
  });

  it('a planet\'s life is gathered where it stands, and dead by the Earth\'s count of epochs', async () => {
    const world = PLANET_LIFE.verdane.life;
    const later = earthEpoch(0, world);
    const env: NurseryEnv = { ...SHORE, world };
    const { life, nursery } = place('flower', { id: 'verdane-test', env, epoch: EPOCH - later, on: 'verdane' });
    // On the same spot of the Earth there is nothing.
    await swing(BUCKET);
    expect(harvest).not.toHaveBeenCalled();
    self.pos = groundToScene(HOME, 'verdane', 0.9);
    await swing(BUCKET);
    expect(harvest).toHaveBeenCalledTimes(1);
    expect(harvest.mock.calls[0][0]).toBe('fibre');
    expect(listDiscoveries()).toHaveLength(1);
    expect(keptAt('verdane-test', EPOCH)?.get(77)).toBe(666);
    expect(keptIn(nursery, life.checkpoint, { ticks: 1000 })?.get(77)).toBe(666);
  });

  it('a fish-kin in a planet\'s pool is not promised to a line that can\'t be cast there', async () => {
    place('fish', { id: 'verdane-test', env: { ...SHORE, world: PLANET_LIFE.verdane.life }, on: 'verdane' });
    self.pos = groundToScene(HOME, 'verdane', 0.9);
    await swing(BUCKET);
    expect(harvest).not.toHaveBeenCalled();
    expect(JSON.stringify(Object.values(toastFns).flatMap((f) => f.mock.calls))).toContain('too quick to gather');
  });

  it('killing the last of a lineage ends it; fruit and honey kill nothing', async () => {
    place('chicken');
    for (let i = 0; i < 3; i++) await swing(KNIFE);
    expect(keptAt('shore-test', EPOCH)?.get(77)).toBe(0);
    place('bee', { id: 'bee-place' });
    await swing(BUCKET);
    expect(keptAt('bee-place', EPOCH)).toBeUndefined();
  });

  it('survives a reload within the epoch, and follows a body through its divisions', async () => {
    clockAt(EPOCH);
    standAt(HOME);
    const { life } = place('chicken', { bodies: 1 });
    await swing(KNIFE);
    const id = life.colony.cells.id[0];
    _resetEvolvedHarvestForTest(false);
    followLife('shore-test', { type: 'fission', parentId: id, parentEnergy: 1, parentAge: 9, daughters: [11, 12], energies: [0.5, 0.5] });
    expect([id, 11, 12].every((x) => isTaken('shore-test', x))).toBe(true);
    place('chicken', { bodies: 1 });
    await swing(KNIFE);
    expect(harvest).toHaveBeenCalledTimes(1);
  });

  it('a catch told by another device also takes what this one already saw born of it', () => {
    clockAt(EPOCH);
    const { life } = place('chicken', { bodies: 1 });
    const id = life.colony.cells.id[0];
    const born = (parentId: number, daughters: [number, number]) =>
      followLife('shore-test', { type: 'fission', parentId, parentEnergy: 1, parentAge: 9, daughters, energies: [0.5, 0.5] });
    born(id, [11, 12]);
    born(12, [13, 14]);
    expect(isTaken('shore-test', 14)).toBe(false);
    evolvedTakes.add({ [EPOCH]: { gone: [`shore-test:${id}`], rest: [] } });
    expect([11, 12, 13, 14].every((x) => isTaken('shore-test', x))).toBe(true);
  });

  it('watching a colony changes nothing in it', () => {
    const env = defaultEnv(3);
    const a = new NurseryLife(env), b = new NurseryLife(env);
    const all = { epochs: Infinity, ticks: Infinity };
    a.advanceTo(40, 60, all);
    b.advanceTo(40, 60, all, (e) => followLife('x', e));
    expect(b.colony.count).toBe(a.colony.count);
    expect([...b.colony.cells.id]).toEqual([...a.colony.cells.id]);
    expect(b.colony.cells.derived.slice(0, DERIVED)).toEqual(a.colony.cells.derived.slice(0, DERIVED));
  });
});
