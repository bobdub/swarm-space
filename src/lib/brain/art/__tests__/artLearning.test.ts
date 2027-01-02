import { describe, expect, it } from 'vitest';
import { LAB_MATERIALS, type LabMaterialId } from '@/lib/remix/labMaterials';
import { summarizePicture } from '@/lib/remix/pictureSummary';
import { readPicture, type LabPicture } from '@/lib/world/labPicture';
import { judge, signatureOf } from '../artGate';
import { paintPicture } from '../artGenerator';
import {
  BASE_WEIGHT, SELF_SHARE, SELF_WINDOW, emptyArtMemory, learnFromPerson, learnFromSelf, lessonOf, styleOf, weights,
} from '../artMemory';

const color = (id: LabMaterialId) => LAB_MATERIALS.find((m) => m.id === id)!.color;
/** Straight lines down the left side, in two materials. */
const leftStripes = (a: LabMaterialId, b: LabMaterialId): LabPicture => ({
  w: 1000, h: 1000, bg: '#f3ead6',
  strokes: Array.from({ length: 12 }, (_, i) => ({ c: color(i % 2 ? a : b), s: 12, p: [30 + i * 30, 40, 30 + i * 30, 960] })),
});
const lesson = (p: LabPicture) => lessonOf(summarizePicture(p));
const taught = (p: LabPicture, times: number) => {
  let mem = emptyArtMemory();
  for (let i = 0; i < times; i++) mem = learnFromPerson(mem, lesson(p));
  return mem;
};

describe('painting', () => {
  it('always makes the same sound picture from the same memory, topic and seed', () => {
    const one = paintPicture(styleOf(emptyArtMemory()), 'night sea', '1')!;
    expect(paintPicture(styleOf(emptyArtMemory()), 'night sea', '1')).toEqual(one);
    expect(readPicture(one.picture)).toBe(one.picture);
    expect(one.q).toBeGreaterThan(0);
    expect(paintPicture(styleOf(emptyArtMemory()), 'night sea', '2')!.picture).not.toEqual(one.picture);
  });

  it('mixes its paints where its lines cross', () => {
    const s = summarizePicture(paintPicture(styleOf(emptyArtMemory()), 'gold star', '5')!.picture);
    expect(s.palette.some((p) => Object.keys(p.recipe).length === 2)).toBe(true);
  });

  it('takes after the pictures it was shown', () => {
    const before = styleOf(emptyArtMemory()), after = styleOf(taught(leftStripes('gem', 'stone'), 20));
    let gems = 0, left = 0, wasLeft = 0;
    for (let i = 0; i < 12; i++) {
      const p = paintPicture(after, '', String(i))!;
      if (p.materials.slice(0, 2).some((m) => m === 'gem' || m === 'stone')) gems++;
      const half = (pic: LabPicture) => summarizePicture(pic).cells.reduce((n, c, k) => n + (k % 8 < 4 ? c.ink : -c.ink), 0);
      left += half(p.picture); wasLeft += half(paintPicture(before, '', String(i))!.picture);
    }
    expect(gems).toBeGreaterThanOrEqual(11);
    expect(left).toBeGreaterThan(wasLeft);
  });

  it('nearly always paints something the gate lets through', () => {
    const recent: number[][] = [];
    let ok = 0;
    for (let i = 0; i < 40; i++) {
      const s = summarizePicture(paintPicture(styleOf(emptyArtMemory()), '', `t${i}`)!.picture);
      if (judge(s, recent.slice(-12)) === 'ok') ok++;
      recent.push(signatureOf(s));
    }
    expect(ok).toBeGreaterThanOrEqual(36);
  });
});

describe('the gate', () => {
  const gold = color('gold'), water = color('water');
  it('turns away the empty, the painted over, the one-coloured and the repeat', () => {
    const line = (c: string, s: number, y: number) => ({ c, s, p: [0, y, 1000, y] });
    const pic = (strokes: LabPicture['strokes']) => summarizePicture({ w: 1000, h: 1000, bg: '#f3ead6', strokes });
    expect(judge(pic([line(gold, 7, 500)]), [])).toBe('empty');
    expect(judge(pic(Array.from({ length: 14 }, (_, i) => line(i % 2 ? gold : water, 80, i * 75))), [])).toBe('full');
    expect(judge(pic([100, 300, 500, 700].map((y) => line(gold, 30, y))), [])).toBe('one-color');
    const good = pic([100, 300, 500, 700].map((y, i) => line(i % 2 ? gold : water, 30, y)));
    expect(judge(good, [])).toBe('ok');
    expect(judge(good, [signatureOf(good)])).toBe('repeat');
  });
});

describe('learning from itself', () => {
  it('never weighs more than its share, however often it happens', () => {
    for (const humans of [0, 1, 5, 200]) {
      let mem = taught(leftStripes('water', 'wood'), humans);
      for (let i = 0; i < 100; i++) mem = learnFromSelf(mem, lesson(leftStripes('gold', 'gold')));
      expect(mem.self).toHaveLength(SELF_WINDOW);
      expect(weights(mem).self).toBeLessThanOrEqual(SELF_SHARE + 1e-9);
      expect(weights(mem).base).toBeGreaterThan(BASE_WEIGHT / 50);
    }
  });

  it('does not spiral: after hundreds of its own pictures the style is where people left it', () => {
    let mem = taught(leftStripes('water', 'wood'), 10);
    const start = styleOf(mem);
    for (let turn = 1; turn <= 400; turn++) {
      const p = paintPicture(styleOf(mem), '', String(turn))!;
      if (turn % 25 === 0) mem = learnFromSelf(mem, lesson(p.picture));
    }
    const end = styleOf(mem);
    for (const m of LAB_MATERIALS) expect(Math.abs(end.materials[m.id] - start.materials[m.id])).toBeLessThan(0.1);
    const ink = (s: typeof end) => s.ink.reduce((a, b) => a + b, 0);
    expect(ink(end) / ink(start)).toBeGreaterThan(0.85);
    expect(ink(end) / ink(start)).toBeLessThan(1.15);
  });
});
