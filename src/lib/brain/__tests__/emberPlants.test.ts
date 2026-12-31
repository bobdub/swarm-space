import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getBuilderBlockEngine } from '../builderBlockEngine';
import { GROW_H } from '../npc/villageGarden';
import { CROP_GROW_H, CROP_GROW_MS, CROP_LIFE_MS, CROP_YIELD, LIVING_CROPS, cropGrowth, cropInReach, cropsPicked, pickCrop } from '../emberIsle/cropGrowth';
import { emberCrops } from '../emberIsle/emberCrops';
import { EMBER_PROPS, emberIsleNormal, onEmberTrace, planMetres, planNormal } from '../emberIsle/emberIslePlan';
import { EMBER_PLANT_KINDS, emberPlantId } from '../emberIsle/emberPlants';
import { emberSolidDeck } from '../emberIsle/emberSolids';
import { groundElevationAt } from '../groundHeight';
import { registerClearedGround } from '../nature/clearedGround';
import { _resetWildLandForTest, isWildPieceTaken, isWildTreeDown, syncWildLand, wildPatchesNear, WILD_PATCH_COUNT, WILD_TREE_REGROW_MS } from '../nature/wildLand';
import { recordNatureEvent } from '@/lib/world/natureEventsStore';

const plants = EMBER_PROPS.filter((p) => EMBER_PLANT_KINDS[p.kind]);
const at = (id: string) => planNormal(EMBER_PROPS.find((p) => p.id === id)!.at);
const reset = () => { _resetWildLandForTest(); localStorage.clear(); cropsPicked.forget(); };
beforeEach(reset);
afterEach(reset);

describe("the living plants of Ember's Brew", () => {
  it('stands each tree and flower of the story as a living block, on its own cleared ground', () => {
    const undo = registerClearedGround(onEmberTrace);
    try {
      expect(plants.length).toBeGreaterThan(15);
      for (const p of plants) {
        syncWildLand(planNormal(p.at));
        const block = getBuilderBlockEngine().getBlock(`${EMBER_PLANT_KINDS[p.kind]}:${emberPlantId(p.id)}`);
        expect(block?.meta.look, p.id).toBe(p.kind);
      }
    } finally { undo(); }
  });

  it('gives way to what a player builds there, as any wild plant does', () => {
    const undo = registerClearedGround(() => true);
    try {
      syncWildLand(at('fruit-tree'));
      expect(getBuilderBlockEngine().getBlock('tree:ember-fruit-tree')).toBeUndefined();
    } finally { undo(); }
  });

  it('is not counted among the patches the bees live by', () => {
    for (const p of plants) expect(wildPatchesNear(planNormal(p.at), 200).every((i) => i < WILD_PATCH_COUNT)).toBe(true);
  });

  it('is felled for everyone, lets a walker through, and stands again', () => {
    const n = at('fruit-tree'), solid = () => emberSolidDeck().confine!(n, groundElevationAt(n), 0.3);
    syncWildLand(n);
    const tree = getBuilderBlockEngine().getBlock('tree:ember-fruit-tree')!;
    expect(solid()).not.toBeNull();
    const now = Date.now();
    recordNatureEvent('fell', tree.bodyId, tree.anchorPeerId, 0, 0, now - 1000);
    expect(isWildTreeDown('ember-fruit-tree', now)).toBe(true);
    expect(solid()).toBeNull();
    expect(isWildTreeDown('ember-fruit-tree', now + WILD_TREE_REGROW_MS)).toBe(false);
  });

  it('keeps a picked flower gone until it grows back', () => {
    const n = at('black-flower');
    syncWildLand(n);
    getBuilderBlockEngine().removeBlock('flower:ember-black-flower');
    expect(isWildPieceTaken('flower:ember-black-flower', 'flower')).toBe(true);
    syncWildLand(n);
    expect(getBuilderBlockEngine().getBlock('flower:ember-black-flower')).toBeUndefined();
  });
});

describe("the crops of Ember's Brew", () => {
  const T = 1_798_750_000_000;
  it('ripen in the time the villagers\' gardens take', () => expect(CROP_GROW_H).toBe(GROW_H));

  it('come up, ripen and seed again, each plant in its own time', () => {
    for (const kind of LIVING_CROPS) {
      const all = emberCrops()[kind].map((_, i) => cropGrowth(kind, i, T));
      expect(all.every((g) => g >= 0 && g <= 1), kind).toBe(true);
      expect(all.filter((g) => g === 1).length / all.length, kind).toBeGreaterThan(0.6);
      expect(cropGrowth(kind, 0, T + CROP_LIFE_MS)).toBeCloseTo(all[0], 6);
    }
    const corn = emberCrops().corn.map((_, i) => cropGrowth('corn', i, T));
    expect(corn.filter((g) => g < 1).length).toBeGreaterThan(100);
    const young = corn.findIndex((g) => g > 0.2 && g < 0.5);
    expect(cropGrowth('corn', young, T + CROP_GROW_MS / 4)).toBeCloseTo(corn[young] + 0.25, 6);
  });

  it('gives a ripe plant once, and again when it has grown back', () => {
    const now = Date.now();
    for (const kind of LIVING_CROPS) {
      // One that stands ripe long enough to grow back within its life.
      const i = emberCrops()[kind].findIndex((_, k) => cropGrowth(kind, k, now) === 1 && cropGrowth(kind, k, now + CROP_GROW_MS) === 1);
      expect(i, `${kind} · ${CROP_YIELD[kind].name}`).toBeGreaterThanOrEqual(0);
      pickCrop({ kind, i }, now);
      expect(cropGrowth(kind, i, now)).toBe(0);
      expect(cropGrowth(kind, i, now + CROP_GROW_MS / 2)).toBeCloseTo(0.5, 6);
      expect(cropGrowth(kind, i, now + CROP_GROW_MS)).toBe(1);
    }
  });

  it('finds the nearest ripe plant in reach, and none from the air or outside the fields', () => {
    const now = Date.now(), i = emberCrops().corn.findIndex((_, k) => cropGrowth('corn', k, now) === 1);
    const c = emberCrops().corn[i], n = emberIsleNormal(c.x, c.z), h = groundElevationAt(n);
    expect(cropInReach(n, h, now)).toMatchObject({ kind: 'corn', i, ripe: true });
    pickCrop({ kind: 'corn', i }, now);
    expect(cropInReach(n, h, now)?.i).not.toBe(i);
    expect(cropInReach(n, h + 10, now)).toBeNull();
    const [x, z] = planMetres([66, 760]);
    expect(cropInReach(emberIsleNormal(x, z), groundElevationAt(emberIsleNormal(x, z)), now)).toBeNull();
  });

  it('forgets no pick before the plant has grown back, however many are picked, and keeps none that is no plant', () => {
    const now = Date.now(), all: Record<string, number> = {};
    for (const kind of LIVING_CROPS) emberCrops()[kind].forEach((_, i) => { all[`${kind}:${i}`] = now - 1000; });
    const count = Object.keys(all).length;
    expect(count).toBeGreaterThan(4000);
    const { read, join } = cropsPicked.kind;
    expect(Object.keys(join(read({ ...all, 'corn:999999': now, 'corn:x': now, 'gold:1': now })!, {}))).toHaveLength(count);
    expect(join({ 'corn:1': now - CROP_GROW_MS - 1000 }, {})).toEqual({});
  });
});
