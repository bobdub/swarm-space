import { describe, expect, it } from 'vitest';
import { INNER_SYMBOLS, SHELL_DEFS } from '@/lib/brain/elements';
import { BLANK_BAR_ID, FISHING_ROD_ID, JETTY_ID, USER_HOUSE_ID, getPrefab, listPrefabsBySection } from '@/lib/brain/prefabHouseCatalog';
import { prefabCost } from '../materials';

const IDS = [USER_HOUSE_ID, JETTY_ID, BLANK_BAR_ID, FISHING_ROD_ID];
const REAL = new Set<string>([...SHELL_DEFS.flatMap((s) => s.symbols), ...INNER_SYMBOLS]);

describe('the chemistry of the buildings and the rod', () => {
  it.each(IDS)('%s is made of real elements and derives its physics from them', (id) => {
    const p = getPrefab(id)!;
    expect(p.constituents.length).toBeGreaterThan(0);
    for (const c of p.constituents) {
      expect(REAL.has(c.symbol), c.symbol).toBe(true);
      expect(c.count).toBeGreaterThan(0);
    }
    expect(p.mass).toBeGreaterThan(0);
    expect(p.basin).toBeGreaterThan(0);
    for (const v of [p.waterResistance, p.flammability]) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
  });

  it('lists the three buildings in their own section and the rod with the tools', () => {
    expect(listPrefabsBySection('buildings').map((p) => p.id)).toEqual([USER_HOUSE_ID, JETTY_ID, BLANK_BAR_ID]);
    expect(listPrefabsBySection('tools').map((p) => p.id)).toContain(FISHING_ROD_ID);
  });

  it('burns timber more readily than stone, and weighs a stone bar heavier than a house', () => {
    expect(getPrefab(JETTY_ID)!.flammability).toBeGreaterThan(getPrefab(BLANK_BAR_ID)!.flammability);
    expect(getPrefab(BLANK_BAR_ID)!.mass).toBeGreaterThan(getPrefab(USER_HOUSE_ID)!.mass);
  });

  it('costs all five materials for a house and the bar, plus gathered goods', () => {
    for (const id of [USER_HOUSE_ID, BLANK_BAR_ID]) {
      const c = prefabCost(id);
      for (const m of ['wood', 'stone', 'water', 'fibre', 'food'] as const) expect(c[m], `${id} ${m}`).toBeGreaterThan(0);
    }
    expect(prefabCost(USER_HOUSE_ID).clay).toBe(6);
    expect(prefabCost(BLANK_BAR_ID)).toMatchObject({ clay: 12, honey: 4 });
    expect(prefabCost(JETTY_ID).salt).toBe(4);
    expect(prefabCost(FISHING_ROD_ID).dirt).toBe(1);
  });
});
