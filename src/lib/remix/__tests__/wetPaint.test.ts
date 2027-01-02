import { describe, expect, it } from 'vitest';
import { MAX_POINTS, MAX_STROKES, pictureFromStrokes, readPicture } from '@/lib/world/labPicture';
import type { LabMaterialId } from '../labMaterials';
import { mixPaint, recipeKey } from '../pigmentMixer';
import { Brush, WetPaper, mixesOn, type PaintStroke } from '../wetPaint';

type Spot = [number, number];
function paint(paper: WetPaper, material: LabMaterialId, ...spots: Spot[]): PaintStroke {
  const at = ([x, y]: Spot) => ({ x, y, pressure: 0.5 });
  const brush = new Brush(paper, material, at(spots[0]));
  for (const s of spots.slice(1)) brush.moveTo(at(s));
  paper.add(brush.stroke);
  return brush.stroke;
}
const keys = (s: PaintStroke) => s.mixes.map((m) => recipeKey(m.recipe));

describe('a brush crossing paint', () => {
  it('mixes half and half where it crosses, then wipes itself clean', () => {
    const paper = new WetPaper();
    const water = paint(paper, 'water', [0, 100], [300, 100]);
    const gold = paint(paper, 'gold', [150, 0], [150, 300]);
    expect(water.mixes).toEqual([]);
    expect(keys(gold)).toEqual(['water:1+gold:1', 'water:1+gold:2', 'water:1+gold:5', 'gold:1']);
    expect(gold.color).toBe(mixPaint({ gold: 1 }).color);
    const met = gold.points[gold.mixes[0].from];
    expect(Math.abs(met.y - 100)).toBeLessThan(6);
    expect(mixesOn([water, gold]).map((m) => m.key)).toContain('water:1+gold:1');
  });

  it('gives the same mixes however the pointer events fall', () => {
    const one = new WetPaper(), many = new WetPaper();
    for (const p of [one, many]) paint(p, 'water', [0, 100], [300, 100]);
    const spots: Spot[] = Array.from({ length: 31 }, (_, i) => [150, i * 10]);
    expect(keys(paint(one, 'gold', [150, 0], [150, 300]))).toEqual(keys(paint(many, 'gold', ...spots)));
  });

  it('starts mixed when it starts on paint, and stays clean on its own material', () => {
    const paper = new WetPaper();
    paint(paper, 'water', [0, 100], [300, 100]);
    expect(paint(paper, 'honey', [50, 100], [50, 300]).mixes[0]).toMatchObject({ from: 0, recipe: { water: 1, honey: 1 } });
    expect(paint(paper, 'water', [200, 0], [200, 300]).mixes).toEqual([]);
  });

  it('can carry three materials', () => {
    const paper = new WetPaper();
    paint(paper, 'water', [0, 100], [300, 100]);
    paint(paper, 'gold', [100, 90], [200, 110]);
    const gem = paint(paper, 'gem', [152, 0], [152, 200]);
    expect(gem.mixes.some((m) => Object.keys(m.recipe).length === 3)).toBe(true);
  });

  it('is forgotten when the paper is cleared', () => {
    const paper = new WetPaper();
    paint(paper, 'water', [0, 100], [300, 100]);
    paper.clear();
    expect(paint(paper, 'gold', [150, 0], [150, 300]).mixes).toEqual([]);
  });
});

describe('a mixed drawing as a picture', () => {
  it('keeps the mixed colours, in the shape every release can read', () => {
    const paper = new WetPaper();
    const strokes = [paint(paper, 'water', [0, 100], [300, 100]), paint(paper, 'gold', [150, 0], [150, 300])];
    const pic = pictureFromStrokes(strokes)!;
    expect(pic.strokes.map((s) => s.c)).toContain(mixPaint({ water: 1, gold: 1 }).color);
    expect(Object.keys(pic.strokes[0]).sort()).toEqual(['c', 'p', 's']);
    // The pieces of one line still join up, and share its width.
    const gold = pic.strokes.slice(1);
    for (let i = 1; i < gold.length; i++) expect(gold[i].p.slice(0, 2)).toEqual(gold[i - 1].p.slice(-2));
    expect(new Set(gold.map((s) => s.s)).size).toBe(1);
    expect(readPicture(pic)).toBe(pic);
  });

  it('stays small when hundreds of lines cross, and keeps every line', () => {
    const paper = new WetPaper();
    const strokes: PaintStroke[] = [];
    for (let i = 0; i < 40; i++) strokes.push(paint(paper, 'water', [0, i * 20], [800, i * 20]));
    for (let i = 0; i < 40; i++) strokes.push(paint(paper, 'gem', [i * 20, 0], [i * 20, 800]));
    const pic = pictureFromStrokes(strokes)!;
    expect(readPicture(JSON.parse(JSON.stringify(pic)))).not.toBeNull();
    expect(pic.strokes.length).toBeLessThanOrEqual(MAX_STROKES);
    expect(pic.strokes.reduce((n, s) => n + s.p.length / 2, 0)).toBeLessThanOrEqual(MAX_POINTS);
    expect(new Set(pic.strokes.filter((s) => s.p[1] !== s.p[3]).map((s) => s.p[0])).size).toBe(40);
  });
});
