/**
 * Filling pits: each Dirt put back raises a pit's floor one dig step, and
 * once `DIRT_TO_GRASS_OVER` Dirt has gone in the pit grasses over by itself.
 * Without that Dirt a pit never closes on its own.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  _resetCarvedCellsForTest,
  carveCell,
  digCellKeyFor,
  DIG_STEP_M,
  DIRT_TO_GRASS_OVER,
  fillCell,
  getCarvedCell,
  getCarvedDepth,
  GRASS_OVER_MS,
  hydrateCarvedCells,
  isGrassingOver,
  settleCarvedCells,
} from '@/lib/world/carvedCellsStore';
import type { Vec3 } from '@/lib/brain/earth';

const N: Vec3 = [0.3, 0.9, 0.3];
const key = digCellKeyFor(N);
const T0 = 1_000_000;

function digSteps(n: number): void {
  for (let i = 0; i < n; i++) carveCell(N);
}

beforeEach(() => {
  localStorage.clear();
  _resetCarvedCellsForTest();
  hydrateCarvedCells();
});

describe('filling a pit with Dirt', () => {
  it('raises the floor one dig step per Dirt', () => {
    digSteps(10);
    const deep = getCarvedDepth(key, T0);
    const r = fillCell(key, T0);
    expect(r?.filledDirt).toBe(1);
    expect(getCarvedDepth(key, T0)).toBeCloseTo(deep - DIG_STEP_M, 6);
    expect(getCarvedCell(key)?.shellId).toBe('dirt');
  });

  it('does nothing where there is no pit', () => {
    expect(fillCell(key, T0)).toBeNull();
  });

  it('a pit filled level is gone', () => {
    digSteps(2);
    fillCell(key, T0);
    const r = fillCell(key, T0);
    expect(r?.cell).toBeNull();
    expect(getCarvedCell(key)).toBeUndefined();
    expect(getCarvedDepth(key, T0)).toBe(0);
  });

  it('a dug pit never grasses over without Dirt', () => {
    digSteps(10);
    const deep = getCarvedDepth(key, T0);
    settleCarvedCells(T0 + 10 * GRASS_OVER_MS);
    expect(getCarvedDepth(key, T0 + 10 * GRASS_OVER_MS)).toBe(deep);
  });

  it('too little Dirt does not start grass growing', () => {
    digSteps(10);
    for (let i = 0; i < DIRT_TO_GRASS_OVER - 1; i++) fillCell(key, T0);
    const d = getCarvedDepth(key, T0);
    expect(isGrassingOver(getCarvedCell(key)!)).toBe(false);
    expect(getCarvedDepth(key, T0 + 10 * GRASS_OVER_MS)).toBe(d);
  });

  it(`after ${DIRT_TO_GRASS_OVER} Dirt the pit grasses over by itself within about an hour`, () => {
    digSteps(30);
    let last = null;
    for (let i = 0; i < DIRT_TO_GRASS_OVER; i++) last = fillCell(key, T0);
    expect(last?.startedGrassing).toBe(true);
    const start = getCarvedDepth(key, T0);
    expect(getCarvedCell(key)?.shellId).toBe('grass');

    const half = getCarvedDepth(key, T0 + GRASS_OVER_MS / 2);
    expect(half).toBeLessThan(start);
    expect(half).toBeGreaterThan(0);

    expect(settleCarvedCells(T0 + GRASS_OVER_MS + 1)).toBe(true);
    expect(getCarvedCell(key)).toBeUndefined();
  });

  it('a shallow pit grasses over no faster than a step every ten minutes', () => {
    digSteps(DIRT_TO_GRASS_OVER + 1);
    for (let i = 0; i < DIRT_TO_GRASS_OVER; i++) fillCell(key, T0);
    const left = getCarvedDepth(key, T0);
    expect(left).toBeGreaterThan(0);
    expect(getCarvedDepth(key, T0 + 5 * 60 * 1000)).toBeCloseTo(left / 2, 6);
  });

  it('more Dirt in a grassing pit only brings it up sooner', () => {
    digSteps(30);
    for (let i = 0; i < DIRT_TO_GRASS_OVER; i++) fillCell(key, T0);
    const later = T0 + 60_000;
    const before = getCarvedDepth(key, later);
    fillCell(key, later);
    expect(getCarvedDepth(key, later)).toBeCloseTo(before - DIG_STEP_M, 6);
    expect(isGrassingOver(getCarvedCell(key)!)).toBe(true);
  });

  it('digging into a filled pit stops it grassing over and resets the Dirt count', () => {
    digSteps(10);
    for (let i = 0; i < DIRT_TO_GRASS_OVER; i++) fillCell(key, T0);
    carveCell(N);
    const cell = getCarvedCell(key)!;
    expect(isGrassingOver(cell)).toBe(false);
    expect(cell.filledDirt ?? 0).toBe(0);
    expect(fillCell(key, T0)?.filledDirt).toBe(1);
  });

  it('a grassing pit catches up after the browser was closed', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      digSteps(30);
      for (let i = 0; i < DIRT_TO_GRASS_OVER; i++) fillCell(key, Date.now() - 2 * GRASS_OVER_MS);
      // Let the throttled write land, then reload.
      vi.advanceTimersByTime(5000);
      _resetCarvedCellsForTest();
      hydrateCarvedCells();
      expect(getCarvedCell(key)).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });
});
