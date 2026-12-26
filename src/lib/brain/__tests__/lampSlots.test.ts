import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { chooseLamps, LAMP_SLOTS } from '../lampSlots';

const lamp = (intensity: number, distance: number, away: number) => ({ intensity, distance, away });

describe('the lamps that light the world', () => {
  it('are the ones that light most of the view, and never more than there are slots', () => {
    const near = lamp(4, 14, 3), far = lamp(4, 14, 60), off = lamp(0, 14, 1), vast = lamp(20, 288, 60);
    expect(chooseLamps([far, off, near, vast], 2)).toEqual([vast, near]);
    expect(chooseLamps([far, off])).toEqual([far]);
    expect(chooseLamps(Array.from({ length: 30 }, (_, i) => lamp(4, 14, i)))).toHaveLength(LAMP_SLOTS);
  });

  it('are all hung with Lamp, so the number of lights never changes', () => {
    const lit: string[] = [];
    for (const dir of ['src/components/brain', 'src/components/world']) {
      for (const file of readdirSync(dir, { recursive: true, encoding: 'utf8' })) {
        if (/\.tsx?$/.test(file) && /^\s*<(point|spot)Light/m.test(readFileSync(join(dir, file), 'utf8'))) lit.push(file);
      }
    }
    expect(lit).toEqual(['CelestialLight.tsx']);
  });
});
