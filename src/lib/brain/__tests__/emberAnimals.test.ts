import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), message: vi.fn(), warning: vi.fn() } }));
const self = vi.hoisted(() => ({ pos: [0, 0, 0] as [number, number, number] }));
vi.mock('@/lib/brain/uqrcPhysics', () => ({ getBrainPhysics: () => ({ getBody: () => ({ pos: self.pos }) }) }));
vi.mock('@/lib/world/swingFxBus', () => ({ emitImpactFx: vi.fn(), emitSwingFx: vi.fn() }));

import { _resetHarvestedForTest } from '@/lib/remix/harvestedInventory';
import { tryCatchEmberAnimal } from '@/lib/world/emberHunting';
import { materialTotals } from '@/lib/world/materials';
import { HEN_EVENT_TTL_MS, _resetNatureEventsForTest, listNatureEvents, recordNatureEvent } from '@/lib/world/natureEventsStore';
import { EARTH_RADIUS, GAME_DAY_SECONDS, getEarthPose, getEarthPoseTime, quatRotate, type Vec3 } from '../earth';
import {
  ANIMAL_BACK_MS, ANIMAL_BIRTH_MS, ANIMAL_EVENT_ANCHOR, EMBER_ANIMAL_KINDS, animalPoseAt, emberAnimalDeck, emberAnimalPlaces, emberAnimalPose, emberAnimalsAt,
  _resetEmberAnimalsForTest, nearestEmberAnimal, type EmberAnimalKind,
} from '../emberIsle/emberAnimals';
import { EMBER_PROPS, planMetres } from '../emberIsle/emberIslePlan';
import { emberSolidDeck } from '../emberIsle/emberSolids';
import { emberWaterDepthAt } from '../emberIsle/emberWater';

const T = 9_000_000, NOW = Date.UTC(2027, 0, 5);
const reset = () => { _resetNatureEventsForTest(); _resetEmberAnimalsForTest(); _resetHarvestedForTest(); };
beforeEach(reset);
afterEach(reset);

describe("the living beasts of Ember's Brew", () => {
  it('keeps each of the story at its own spot, and a pack and a few more about the lone ones', () => {
    const count = (k: EmberAnimalKind) => emberAnimalPlaces().filter((p) => p.kind === k).length;
    expect([count('cow'), count('wolf'), count('frog'), count('toad')]).toEqual([4, 3, 3, 3]);
    for (const p of EMBER_PROPS.filter((q) => q.kind in EMBER_ANIMAL_KINDS)) {
      const [x, z] = planMetres(p.at);
      expect(emberAnimalPlaces().some((a) => a.home[0] === x && a.home[1] === z), p.id).toBe(true);
    }
  });

  it('walks, feeds and rests every day, without a jump, on dry ground, through no fence or stall', () => {
    const solid = emberSolidDeck();
    for (const p of emberAnimalPlaces()) {
      const done = new Set<string>(), kind = EMBER_ANIMAL_KINDS[p.kind];
      let last = animalPoseAt(p, T);
      for (let t = 1; t <= GAME_DAY_SECONDS; t++) {
        const pose = animalPoseAt(p, T + t);
        done.add(pose.act);
        expect(Math.hypot(pose.m[0] - last.m[0], pose.m[1] - last.m[1]), p.id).toBeLessThan(kind.paceMps * 1.01);
        expect(Math.abs(pose.elevation - last.elevation), p.id).toBeLessThan(1);
        last = pose;
        if (t % 7 === 0) {
          const young = emberAnimalPose({ id: 'young', place: p, kind: p.kind, size: 0.5, beside: true }, T + t);
          expect(emberWaterDepthAt(young.normal), p.id).toBe(0);
          expect(solid.confine!(young.normal, young.elevation, 0.1), p.id).toBeNull();
          expect(Math.hypot(young.m[0] - pose.m[0], young.m[1] - pose.m[1]), p.id).toBeCloseTo(kind.besideM, 5);
        }
        if (t % 7 || Math.hypot(pose.m[0] - p.home[0], pose.m[1] - p.home[1]) < 1.1) continue;
        expect(emberWaterDepthAt(pose.normal), p.id).toBe(0);
        expect(solid.confine!(pose.normal, pose.elevation, 0.1), p.id).toBeNull();
      }
      expect([...done].sort(), p.id).toEqual(['feed', 'rest', 'walk']);
    }
  });

  it('has a young one take the place of each old one, and never an empty place', () => {
    for (const p of emberAnimalPlaces()) {
      const { lifeDays, growDays } = EMBER_ANIMAL_KINDS[p.kind], held = new Set<string>();
      let young = 0;
      for (let h = 0; h < lifeDays * 2 * 24; h += 6) {
        const here = emberAnimalsAt(NOW + h * 3_600_000).filter((a) => a.place === p);
        expect(here.filter((a) => a.size === 1 && !a.beside)).toHaveLength(1);
        for (const a of here) { held.add(a.id); if (a.beside) young++; }
      }
      expect(held.size, p.id).toBeGreaterThanOrEqual(3);
      expect(young * 6 / 24, p.id).toBeCloseTo(growDays * 2, 0);
    }
  });

  it('is gone for everyone once caught, and back within the hour by a birth', () => {
    const now = Date.now();
    const cow = emberAnimalsAt(now).find((a) => a.kind === 'cow' && !a.beside)!;
    recordNatureEvent('hen-caught', cow.id, ANIMAL_EVENT_ANCHOR, 0, 0, now);
    const at = (ms: number) => emberAnimalsAt(now + ms).filter((a) => a.place === cow.place && !a.beside);
    expect(at(1000)).toEqual([]);
    expect(at(ANIMAL_BIRTH_MS + 1000)[0].size).toBeLessThan(0.4);
    expect(at(ANIMAL_BACK_MS)[0].size).toBe(1);
    // By the time the event is forgotten, nothing changes any more.
    expect(ANIMAL_BACK_MS).toBeLessThan(HEN_EVENT_TTL_MS);
  });

  it('gives its Food to a knife in reach, and to nothing else', () => {
    const cow = emberAnimalsAt(Date.now()).find((a) => a.kind === 'cow' && !a.beside && a.size === 1)!;
    const stand = (n: Vec3, up: number) => {
      const pose = getEarthPose(), w = quatRotate(pose.spinQuat, n.map((v) => v * (EARTH_RADIUS + up + 0.9)) as Vec3);
      self.pos = [pose.center[0] + w[0], pose.center[1] + w[1], pose.center[2] + w[2]];
    };
    const pose = emberAnimalPose(cow, getEarthPoseTime());
    stand(pose.normal, pose.elevation);
    expect(tryCatchEmberAnimal('tool_axe_stone', 'me')).toBe(false);
    expect(tryCatchEmberAnimal('tool_knife_stone', 'me')).toBe(true);
    expect(materialTotals().food).toBe(EMBER_ANIMAL_KINDS.cow.food);
    expect(listNatureEvents(ANIMAL_EVENT_ANCHOR)).toHaveLength(1);
    stand([0, 1, 0], 0);
    expect(tryCatchEmberAnimal('tool_knife_stone', 'me')).toBe(false);
  });

  it('stands in the way of a walker where it is now', () => {
    const cow = emberAnimalsAt().find((a) => a.kind === 'cow' && !a.beside && a.size === 1)!;
    const pose = emberAnimalPose(cow), deck = emberAnimalDeck();
    const beside = nearestEmberAnimal(pose.normal, 1)!;
    expect(beside.animal.kind).toBe('cow');
    const n = emberAnimalPose({ ...cow, beside: true }).normal;
    expect(deck.confine!(n, pose.elevation, 1.8)).not.toBeNull();
    expect(deck.confine!([0, 1, 0], 0, 0.3)).toBeNull();
  });
});
