import { describe, expect, it } from 'vitest';
import { EARTH_RADIUS } from '@/lib/brain/earth';
import { isWaterBlock } from '../boundaryMarker';
import { FACE_SPAN_CELLS, LAND_FACE_COUNT, blockIsWhole } from '../landGrid';
import { PLOT_CELL } from '../landPlots';
import {
  BUILDABLE_BLOCKS, PRICE_CEILING, PRICE_FLOOR, cityTier, quoteBlock, quoteLines, scarcity, sumQuotes, type BlockFacts,
} from '../realEstatePricing';

const wild: BlockFacts = {
  basePrice: 3, ownedBlocks: 0, barM: Infinity, jettyM: Infinity, villageM: Infinity,
  nearbyClaims: 0, nearbyStructures: 0, buildings: {}, holeSteps: 0, nearbyHoleSteps: 0,
};
const price = (over: Partial<BlockFacts> = {}) => quoteBlock({ ...wild, ...over }).price;

describe('what land is worth', () => {
  it('is the base price where nothing touches it', () => {
    expect(price()).toBe(3);
    expect(quoteLines(quoteBlock(wild))).toEqual([]);
  });

  it('goes up as more of the planet is owned', () => {
    expect(price({ ownedBlocks: 15_000 })).toBeGreaterThan(price({ ownedBlocks: 5_000 }));
    expect(scarcity(BUILDABLE_BLOCKS * 2)).toBeGreaterThan(1);
    expect(Number.isFinite(scarcity(BUILDABLE_BLOCKS * 2))).toBe(true);
  });

  it('falls smoothly with distance from a bar, a jetty and the village', () => {
    for (const place of ['barM', 'jettyM', 'villageM'] as const) {
      const at = [0, 50, 200, 800].map((m) => price({ [place]: m }));
      expect([...at].sort((a, b) => b - a)).toEqual(at);
      expect(at[0]).toBeGreaterThan(at[3]);
      expect(price({ [place]: 20_000 })).toBe(3);
    }
  });

  it('counts the buildings on it, and loose pieces only so far', () => {
    expect(price({ buildings: { bar: 1 } })).toBeGreaterThan(price({ buildings: { house: 1 } }));
    expect(price({ buildings: { piece: 1000 } })).toBe(price({ buildings: { piece: 10 } }));
  });

  it('loses value with each step dug and gets it all back once level', () => {
    const at = [0, 1, 2, 4].map((holeSteps) => price({ holeSteps }));
    expect([...at].sort((a, b) => b - a)).toEqual(at);
    expect(price({ nearbyHoleSteps: 4 })).toBeLessThan(3);
    expect(quoteBlock({ ...wild, holeSteps: 2 }).dirtToFill).toBe(2);
    expect(price({ holeSteps: 0, nearbyHoleSteps: 0 })).toBe(3);
  });

  it('grows a crossroads into a settlement, a town and a city', () => {
    expect([[0, 0], [12, 0], [0, 7], [300, 0]].map(([c, s]) => cityTier(c, s).id)).toEqual(['wild', 'settlement', 'town', 'city']);
    expect(price({ nearbyClaims: 300 })).toBeGreaterThan(price({ nearbyClaims: 80 }));
  });

  it('never gives land away and never runs away', () => {
    expect(price({ holeSteps: 99, nearbyHoleSteps: 99 })).toBe(3 * PRICE_FLOOR);
    expect(price({ ownedBlocks: BUILDABLE_BLOCKS - 1, buildings: { bar: 3 } })).toBe(3 * PRICE_CEILING);
  });

  it('shows factors that add up to the price, for one block and for many', () => {
    const quotes = [
      quoteBlock({ ...wild, ownedBlocks: 9000, barM: 40, villageM: 200, holeSteps: 1, nearbyClaims: 90 }),
      quoteBlock({ ...wild, holeSteps: 99 }),
      quoteBlock({ ...wild, ownedBlocks: 1e6, buildings: { house: 1 }, jettyM: 3 }),
    ];
    for (const q of [...quotes, sumQuotes(quotes)]) {
      const sum = q.base + Object.values(q.factors).reduce((a, b) => a + b, 0);
      expect(Math.abs(sum - q.price)).toBeLessThan(0.02);
    }
    expect(sumQuotes(quotes)).toMatchObject({ blocks: 3, tier: 'town' });
  });

  it('still knows how many blocks can be owned', () => {
    // Every twelfth block each way, on all twelve faces.
    const step = 12, reach = Math.ceil((EARTH_RADIUS * 0.7) / PLOT_CELL);
    let dry = 0;
    for (let face = 0; face < LAND_FACE_COUNT; face++) {
      const mid = face * FACE_SPAN_CELLS;
      for (let x = -reach; x <= reach; x += step) {
        for (let z = -reach; z <= reach; z += step) if (blockIsWhole(mid + x, z) && !isWaterBlock(mid + x, z)) dry += 1;
      }
    }
    expect(Math.abs((dry * step * step) / BUILDABLE_BLOCKS - 1)).toBeLessThan(0.02);
  }, 60_000);
});
