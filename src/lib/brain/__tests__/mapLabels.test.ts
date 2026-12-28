import { describe, expect, it } from 'vitest';
import { placeLabels } from '../mapLabels';

const at = (text: string, x: number, y: number, width = 40) => ({ text, x, y, gap: 10, width });

describe('mini map names', () => {
  it('writes a name right of its icon, and left of it near the right edge', () => {
    expect(placeLabels([at('Home', 100, 100)], 280)).toMatchObject([{ left: 110, y: 100 }]);
    expect(placeLabels([at('Walkers', 270, 100)], 280)).toMatchObject([{ left: 220, y: 100 }]);
  });

  it('never lets names cover each other, and keeps the first when they crowd', () => {
    const crowd = ['Home', 'Volcano', 'NPC village', 'Plants', 'First walkers', 'First plants'].map((t, i) => at(t, 140 + i, 140 + i, 60));
    const placed = placeLabels(crowd, 280);
    expect(placed[0].text).toBe('Home');
    expect(placed.length).toBeLessThan(crowd.length);
    placed.forEach((a, i) => placed.slice(i + 1).forEach((b) => {
      expect(a.left >= b.left + 60 || b.left >= a.left + 60 || Math.abs(a.y - b.y) >= 12).toBe(true);
    }));
  });
});
