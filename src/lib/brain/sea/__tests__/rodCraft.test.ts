import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { compositionToMolecule } from '@/lib/remix/labMaterials';
import { deriveForgedTool } from '../../toolForge';
import {
  FIGHT_MISSES, FIGHT_ZONES, _resetFishingForTest, cast, getFishing, lineLeft, markerInZone, reel,
  setFishingRandom, setFishingReward, setSharkCheck, sharkComing, strike, updateFishing, type NearShark,
} from '../fishing';
import { ROD_FULL_UNITS, readRodMix, rodHandling, rodRatings } from '../rodCraft';

beforeEach(() => { _resetFishingForTest(); setFishingRandom(() => 0.5); });
afterEach(() => _resetFishingForTest());

const GOLD = rodHandling({ gold: 12 });
const WOOD = rodHandling({ wood: 12 });
const TWIG = rodHandling({ water: 2 });

/** Wait with a shark at `metres`; returns the seconds until something bit, or null. */
function waitForBite(rod: typeof GOLD, metres: () => number, max = 300, speed = 0): number | null {
  cast(0, 30, false, null, false, rod);
  const seek = (): NearShark => ({ id: 'shark-1', metres: metres() });
  for (let t = 0.1; t < max; t += 0.1) {
    updateFishing(t, speed, seek);
    if (getFishing().phase === 'bite') return t;
  }
  return null;
}

describe('what a rod is worth', () => {
  it('rates stronger materials higher for sharks, and supple ones for fish', () => {
    const shark = (['gold', 'gem', 'stone', 'wood', 'fiber', 'honey', 'water'] as const).map((id) => rodRatings({ [id]: 12 }).shark);
    expect([...shark].sort((a, b) => b - a)).toEqual(shark);
    expect(rodRatings({ fiber: 12 }).fish).toBeGreaterThan(rodRatings({ stone: 12 }).fish);
  });

  it('needs a whole rod for its full strength: one stroke of gold is not enough', () => {
    expect(rodRatings({ gold: 1 }).shark).toBeLessThan(rodRatings({ wood: 12 }).shark);
    expect(rodRatings({ gold: ROD_FULL_UNITS * 5 })).toEqual(rodRatings({ gold: ROD_FULL_UNITS }));
  });

  it('makes sharks easier in every way as the rod gets stronger', () => {
    for (const k of ['sharkZone', 'sharkMisses', 'sharkSweep', 'sharkRange', 'sharkHaul'] as const) {
      expect(GOLD[k]).toBeGreaterThan(WOOD[k]);
      expect(WOOD[k]).toBeGreaterThan(TWIG[k]);
    }
  });

  it('stamps the mix into the forged rod, and reads only a sound one from a peer', () => {
    const mol = compositionToMolecule({ wood: 6, gold: 2 }, 'Deep Rod', 1)!;
    const tool = deriveForgedTool(mol, { actionKind: 'fish', rodMix: { wood: 6, gold: 2 } });
    expect(tool).toMatchObject({ actionKind: 'fish', label: 'Deep Rod', rod: { wood: 6, gold: 2 } });
    expect(deriveForgedTool(mol, { actionKind: 'chop', rodMix: { gold: 9 } }).rod).toBeUndefined();
    expect(readRodMix({ gold: 1e12, wood: -3, stone: NaN, plutonium: 9 })).toEqual({ gold: 999 });
    expect(readRodMix({})).toBeNull();
    expect(readRodMix('gold')).toBeNull();
  });
});

describe('a shark rod', () => {
  it('is one better for sharks than for fish, whatever its size', () => {
    for (const mix of [{ gold: 12 }, { gem: 12 }, { stone: 3 }, { gold: 6, wood: 6 }]) expect(rodHandling(mix).forSharks).toBe(true);
    for (const mix of [{ wood: 12 }, { fiber: 12 }, { gold: 4, fiber: 8 }]) expect(rodHandling(mix).forSharks).toBe(false);
  });

  it('is left alone by fish for minutes, where another rod has one in seconds', () => {
    const alone = (rod: typeof GOLD) => waitForBite(rod, () => 500, 900)!;
    expect(alone(WOOD)).toBeLessThan(15);
    expect(alone(GOLD)).toBeGreaterThan(100);
    expect(getFishing().on).toBe('fish');
  });

  it('draws sharks from twice as far, and still lands one hooked out there', () => {
    expect(GOLD.sharkRange).toBeCloseTo(110);
    expect(WOOD.sharkRange).toBeCloseTo(34);
    const t = waitForBite(GOLD, () => 105)!;
    expect(getFishing().on).toBe('shark');
    reel(t);
    expect(getFishing().fight!.need).toBeLessThanOrEqual(8);
  });
});

describe('sharks on a Lab rod', () => {
  it('come because they are near, not by luck, and sooner the nearer they are', () => {
    // The roll that would make every bite a shark, or none, changes nothing.
    for (const roll of [0.001, 0.5, 0.999]) {
      setFishingRandom(() => roll);
      const close = waitForBite(GOLD, () => 5)!;
      expect(getFishing()).toMatchObject({ on: 'shark', sharkId: 'shark-1' });
      const far = waitForBite(GOLD, () => 50)!;
      expect(getFishing().on).toBe('shark');
      expect(far).toBeGreaterThan(close * 2);
    }
  });

  it('never bite from beyond the rod\'s range: a fish does', () => {
    setFishingRandom(() => 0.05);
    expect(waitForBite(WOOD, () => WOOD.sharkRange + 1)).not.toBeNull();
    expect(getFishing().on).toBe('fish');
    // The same shark is within a stronger rod's reach.
    expect(GOLD.sharkRange).toBeGreaterThan(WOOD.sharkRange + 1);
    waitForBite(GOLD, () => WOOD.sharkRange + 1);
    expect(getFishing().on).toBe('shark');
  });

  it('keep coming once they set off, unless outrun or landed by someone else', () => {
    cast(0, 30, false, null, false, GOLD);
    let metres = 10;
    const seek = () => ({ id: 's', metres });
    for (let t = 0.25; t <= 4; t += 0.25) updateFishing(t, 0, seek);
    const got = getFishing().interest;
    expect(got).toBeGreaterThan(0.2);
    // Its loop would carry it away by now, but it is on its way to the float.
    metres = 150;
    updateFishing(5, 0, seek);
    expect(getFishing().interest).toBeGreaterThan(got);
    expect(sharkComing()).toBeLessThan(10);
    const before = getFishing().interest;
    updateFishing(6, 5, seek);
    expect(getFishing().interest).toBeLessThan(before);
    setSharkCheck(() => false);
    updateFishing(7, 0, seek);
    expect(getFishing()).toMatchObject({ interest: 0, near: { metres: 150 } });
    setSharkCheck(null);
    expect(waitForBite(GOLD, () => 5, 60, 5)).toBeNull();
  });

  it('take more strikes the farther off they were hooked, fewer on a stronger rod', () => {
    const need = (rod: typeof GOLD, m: number) => {
      const t = waitForBite(rod, () => m)!;
      reel(t);
      return getFishing().fight!.need;
    };
    expect(need(GOLD, 40)).toBeGreaterThan(need(GOLD, 5));
    expect(need(WOOD, 30)).toBeGreaterThan(need(GOLD, 30));
  });

  it('are landed by winning back the line, and lost when the rod gives out or someone else has them', () => {
    const got: unknown[] = [];
    setFishingReward((_f, kind, id) => { got.push([kind, id]); });
    let t = waitForBite(GOLD, () => 30)!;
    reel(t);
    expect(lineLeft()).toBeCloseTo(30);
    let left = 30;
    while (getFishing().phase === 'fight') {
      while (!markerInZone(t)) t += 0.002;
      strike(t);
      expect(lineLeft()).toBeLessThan(left);
      left = lineLeft();
    }
    expect(got).toEqual([['shark', 'shark-1']]);

    const missesToLose = (rod: typeof GOLD) => {
      t = waitForBite(rod, () => 5)!;
      reel(t);
      let n = 0;
      while (getFishing().phase === 'fight') {
        while (markerInZone(t)) t += 0.002;
        strike(t); n++;
      }
      return n;
    };
    expect(missesToLose(TWIG)).toBe(1);
    expect(missesToLose(GOLD)).toBe(4);

    t = waitForBite(GOLD, () => 5)!;
    reel(t);
    setSharkCheck(() => false);
    while (getFishing().phase === 'fight') { while (!markerInZone(t)) t += 0.002; strike(t); }
    expect(getFishing().phase).toBe('missed');
    expect(got).toHaveLength(1);
  });

  it('leave an ordinary rod as it was', () => {
    cast(0, 30, false, null);
    let t = 0;
    while (getFishing().phase === 'waiting') { t += 0.1; updateFishing(t, 0, () => ({ id: 's', metres: 1 })); }
    expect(getFishing()).toMatchObject({ on: 'fish', near: null });
    reel(t);
    expect(getFishing().fight).toMatchObject({ zoneW: FIGHT_ZONES[0], maxMisses: FIGHT_MISSES, line: 0 });
  });
});
