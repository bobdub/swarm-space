import { describe, expect, it } from 'vitest';
import { drawSpaceChart } from '../spaceMapDraw';
import type { SpaceChart } from '@/lib/raven/ship/spaceChart';

const SIZE = 200;
const RANGE = 1000;

/** Draws the chart on a stand-in canvas and returns every text written, with its place. */
function draw(chart: Partial<SpaceChart>) {
  const texts: { text: string; x: number; y: number }[] = [];
  const ctx = new Proxy({}, {
    get: (_, key) => {
      if (key === 'measureText') return () => ({ width: 20 });
      if (key === 'fillText') return (text: string, x: number, y: number) => { texts.push({ text, x, y }); };
      return () => undefined;
    },
    set: () => true,
  }) as unknown as CanvasRenderingContext2D;
  drawSpaceChart(ctx, { worlds: [], sky: [], home: null, ship: null, land: [], ...chart } as SpaceChart, SIZE, RANGE);
  return texts;
}

describe('your land on the space map', () => {
  it('pins only the nearest piece to the edge when it is off the map', () => {
    const texts = draw({ land: [{ x: 9000, ahead: 0, above: 0 }, { x: 3000, ahead: 0, above: 0 }] });
    const flags = texts.filter((t) => t.text === '🚩');
    expect(flags).toHaveLength(1);
    expect(flags[0].x).toBeGreaterThan(SIZE / 2);
    expect(flags[0].x).toBeLessThanOrEqual(SIZE);
    expect(texts).toHaveLength(2); // the flag and its distance
  });

  it('puts the flag beside the pin of its own world, not over it', () => {
    const moon = { id: 'moon', name: 'The Moon', x: 5000, ahead: 0, above: 0, radius: 100, sight: { metres: 4900 } };
    const texts = draw({ worlds: [moon] as unknown as SpaceChart['worlds'], land: [{ x: 4900, ahead: 0, above: 0 }] });
    const world = texts.find((t) => t.text === '🌕')!;
    const flags = texts.filter((t) => t.text === '🚩');
    expect(flags).toHaveLength(1);
    expect(Math.abs(flags[0].x - world.x)).toBeGreaterThan(12);
  });
});
