import { describe, expect, it } from 'vitest';
import { linesOf } from '@/lib/remix/pictureSummary';
import { readPicture, type LabPicture } from '@/lib/world/labPicture';
import { TOO_CLOSE, likeness, paintRemix } from '../artRemix';
import { emptyArtMemory, styleOf } from '../artMemory';
import { MAX_TAUGHT, PER_PROMPT, addDrawing, drawingsFor, promptsOf, readTaught, type TaughtDrawing } from '../artLessons';

/** A blue square with a brown line down through it. */
const PIC: LabPicture = {
  w: 1000, h: 1000, bg: '#f3ead6',
  strokes: [{ c: '#38bdf8', s: 12, p: [200, 200, 800, 200, 800, 800, 200, 800, 200, 200] }, { c: '#8b5a2b', s: 12, p: [500, 80, 500, 920] }],
};
const say = (prompt: string, at = 0): TaughtDrawing => ({ prompt, picture: PIC, at });

describe('which drawings answer a topic', () => {
  const taught = [say('cat'), say('black cat'), say('sun')];
  const found = (topic: string) => drawingsFor(taught, topic).map((t) => t.prompt);
  it('wants every taught word, and takes the closest prompt', () => {
    expect(found('a Cat!')).toEqual(['cat']);
    expect(found('the cat in black')).toEqual(['black cat']);
    expect(found('category')).toEqual([]);
    expect(found('')).toEqual([]);
  });
  it('reads words in any script', () => {
    expect(drawingsFor([say('\u732b')], '\u732b')).toHaveLength(1);
  });
  it('keeps a few of each and not too many', () => {
    let all: TaughtDrawing[] = [];
    for (let i = 0; i < 7; i++) all = addDrawing(all, say(i % 2 ? 'cat' : 'The cat', i));
    expect(all.map((t) => t.at)).toEqual([2, 3, 4, 5, 6]);
    expect(promptsOf(all)).toEqual([{ prompt: 'The cat', drawings: PER_PROMPT }]);
    for (let i = 0; i < 50; i++) all = addDrawing(all, { ...say(`thing ${i}`, i), named: true });
    expect(all).toHaveLength(MAX_TAUGHT);
    // What was taught on purpose outlasts names from the Lab.
    expect(drawingsFor(all, 'cat')).toHaveLength(PER_PROMPT);
    expect(all.at(-1)!.prompt).toBe('thing 49');
  });
  it('leaves out what it cannot read', () => {
    expect(readTaught([say('cat'), { prompt: 'dog', at: 1, picture: {} }, null, { ...say('!'), at: 1 }])).toHaveLength(1);
  });
});

describe('remixing what was taught', () => {
  const style = styleOf(emptyArtMemory());
  const line = (c: string, p: number[]) => ({ c, s: 12, p });
  const ring = (x: number, y: number, r: number) => Array.from({ length: 25 }, (_, i) => [x + Math.cos((i / 12) * Math.PI) * r, y + Math.sin((i / 12) * Math.PI) * r]).flat();
  const sitting: LabPicture = { w: 700, h: 1000, bg: '#f3ead6', strokes: [
    line('#f59e0b', ring(350, 300, 180)), line('#8b5a2b', ring(350, 680, 220)), line('#38bdf8', ring(290, 270, 25)), line('#38bdf8', ring(410, 270, 25)),
  ] };
  const standing: LabPicture = { w: 1000, h: 900, bg: '#f3ead6', strokes: [
    line('#8b5a2b', ring(250, 300, 150)), line('#8b5a2b', ring(600, 480, 210)),
    ...[480, 560, 640, 720].map((x) => line('#8b5a2b', [x, 690, x, 860])),
  ] };
  const many = (drawings: LabPicture[]) => Array.from({ length: 20 }, (_, i) => paintRemix(drawings, style, 'cat', String(i))).filter((p) => p !== null);

  it('tells a copy from another drawing, whichever way round', () => {
    const turned = { ...sitting, strokes: sitting.strokes.map((s) => ({ ...s, c: '#38bdf8', p: s.p.map((v, i) => (i % 2 ? v : 700 - v)) })) };
    expect(likeness(sitting, sitting)).toBeCloseTo(1);
    expect(likeness(turned, sitting)).toBeGreaterThan(0.95);
    expect(likeness(standing, sitting)).toBeLessThan(TOO_CLOSE);
  });

  it.each([['one drawing', [sitting]], ['two drawings', [sitting, standing]]])('never copies, from %s', (_, drawings) => {
    const made = many(drawings);
    expect(made.length).toBeGreaterThan(5);
    for (const { picture } of made) {
      expect(readPicture(picture)).toBe(picture);
      for (const d of drawings) expect(likeness(picture, d)).toBeLessThan(TOO_CLOSE);
    }
    expect(paintRemix(drawings, style, 'cat', '3')).toEqual(paintRemix(drawings, style, 'cat', '3'));
  });

  it('refuses a picture whose own marks bring it near the drawing again', () => {
    for (let i = 1; i <= 40; i++) {
      const made = paintRemix([PIC], style, 'cat', `${i}.0`);
      if (made) expect(likeness(made.picture, PIC)).toBeLessThan(TOO_CLOSE);
    }
  });

  it('puts parts of two drawings together', () => {
    // Eyes come from one and legs from the other: more lines than either has.
    const most = Math.max(...many([sitting, standing]).map((p) => linesOf(p.picture).filter((l) => l.p.length >= 4).length));
    expect(most).toBeGreaterThanOrEqual(8);
  });
});
