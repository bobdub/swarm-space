import { describe, expect, it } from 'vitest';
import { NATURE_CATALOG, natureColor } from '../natureCatalog';

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

describe('nature is drawn as light sees it', () => {
  it('leaves and grass return green, not the white-grey of their atoms', () => {
    for (const kind of ['tree', 'grass'] as const) {
      const [r, g, b] = rgb(natureColor(NATURE_CATALOG[kind]));
      expect(g).toBeGreaterThan(r);
      expect(g).toBeGreaterThan(b);
    }
  });
  it('the pond returns blue, not pale pink', () => {
    const [r, g, b] = rgb(natureColor(NATURE_CATALOG.water));
    expect(b).toBeGreaterThan(g);
    expect(g).toBeGreaterThan(r);
  });
  it('keeps the atom blend for chemistry and falls back to it', () => {
    expect(NATURE_CATALOG.water.color).not.toBe(NATURE_CATALOG.water.appearance);
    expect(natureColor(NATURE_CATALOG.stone)).toBe(NATURE_CATALOG.stone.color);
  });
});
