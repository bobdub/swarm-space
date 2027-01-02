import { beforeEach, describe, expect, it } from 'vitest';
import { hexToRgb, rgbToHsv } from '../fieldElementColor';
import { readLab, resetLab, stirLab } from '../labField';
import { LAB_MATERIALS, type LabMaterialId } from '../labMaterials';
import { CALM, mixPaint, recipeFormula, recipeKey, recipeLabel, toRecipe } from '../pigmentMixer';

const hsv = (hex: string) => rgbToHsv(...hexToRgb(hex));

describe('mixing paint', () => {
  it('leaves a pure material in a calm field exactly its own colour', () => {
    for (const m of LAB_MATERIALS) expect(mixPaint({ [m.id]: 3 }).color).toBe(m.color.toLowerCase());
  });

  it('takes light away: blue water and yellow gold make green', () => {
    const [hue, sat] = hsv(mixPaint({ water: 1, gold: 1 }).color);
    expect(hue).toBeGreaterThan(75);
    expect(hue).toBeLessThan(165);
    expect(sat).toBeGreaterThan(0.3);
  });

  it('is never brighter than the brighter of its two materials, for every pair', () => {
    for (const a of LAB_MATERIALS) for (const b of LAB_MATERIALS) {
      if (a.id === b.id) continue;
      const mixed = hexToRgb(mixPaint({ [a.id]: 1, [b.id]: 1 }).color);
      const ca = hexToRgb(a.color), cb = hexToRgb(b.color);
      mixed.forEach((v, i) => {
        expect(v).toBeLessThanOrEqual(Math.max(ca[i], cb[i]) + 1);
        expect(v).toBeGreaterThanOrEqual(Math.min(ca[i], cb[i]) - 1);
      });
    }
  });

  it('tells what it is made of in whole parts', () => {
    expect(toRecipe({ water: 0.66, gold: 0.34 })).toEqual({ water: 2, gold: 1 });
    expect(toRecipe({ wood: 4, stone: 4 })).toEqual({ wood: 1, stone: 1 });
    expect(toRecipe({ water: 1, gold: 1, gem: 1 })).toEqual({ water: 1, gem: 1, gold: 1 });
    expect(toRecipe({})).toEqual({});
    expect(toRecipe({ wood: NaN, stone: -2 })).toEqual({});
    expect(recipeKey({ gold: 1, water: 2 })).toBe('water:2+gold:1');
    expect(recipeLabel({ gold: 2, water: 1 })).toBe('2 Gold + 1 Water');
    expect(recipeLabel({ gold: 1 })).toBe('Gold');
    expect(recipeFormula({ water: 2, gold: 1 })).toBe('2(H2O) + Fe2');
  });

  it('glows with the field, and the same field always gives the same colour', () => {
    const calm = mixPaint({ water: 2, wood: 1 }, CALM);
    const lively = mixPaint({ water: 2, wood: 1 }, { q: 0.9, curvature: 0.5 });
    expect(hsv(lively.color)[2]).toBeGreaterThan(hsv(calm.color)[2]);
    expect(lively.sheen).toBeGreaterThan(calm.sheen);
    expect(mixPaint({ wood: 10, water: 20 }, { q: 0.9, curvature: 0.5 })).toEqual(lively);
    expect(mixPaint({ water: 1 }, { q: NaN, curvature: NaN }).color).toBe(mixPaint({ water: 1 }).color);
  });
});

describe('the Lab field', () => {
  beforeEach(resetLab);
  const draw = (...ids: LabMaterialId[]) => { resetLab(); ids.forEach((id) => stirLab(id, 4)); return readLab('gold'); };

  it('is calm until something is drawn, then reads the same for the same strokes', () => {
    expect(readLab('gold')).toEqual({ q: 0, curvature: 0 });
    const once = draw('gold', 'water', 'gem');
    expect(once.q).toBeGreaterThan(0.1);
    expect(once.q).toBeLessThan(1);
    expect(draw('gold', 'water', 'gem')).toEqual(once);
    expect(draw('gem', 'wood')).not.toEqual(once);
  });
});
