import { describe, expect, it } from 'vitest';
import { linesOf, summarizePicture } from '@/lib/remix/pictureSummary';
import { readPicture, type LabPicture } from '@/lib/world/labPicture';
import { paintTaught } from '../artGenerator';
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
    for (let i = 0; i < 5; i++) all = addDrawing(all, say(i % 2 ? 'cat' : 'The cat', i));
    expect(all.map((t) => t.at)).toEqual([2, 3, 4]);
    expect(promptsOf(all)).toEqual([{ prompt: 'The cat', drawings: PER_PROMPT }]);
    for (let i = 0; i < 40; i++) all = addDrawing(all, say(`thing ${i}`, i));
    expect(all).toHaveLength(MAX_TAUGHT);
  });
  it('leaves out what it cannot read', () => {
    expect(readTaught([say('cat'), { prompt: 'dog', at: 1, picture: {} }, null, { ...say('!'), at: 1 }])).toHaveLength(1);
  });
});

describe('painting what was taught', () => {
  it('keeps the shape and the paints, and is never quite the same', () => {
    const one = paintTaught([PIC], 'box', '1')!, two = paintTaught([PIC], 'box', '2')!;
    expect(paintTaught([PIC], 'box', '1')).toEqual(one);
    expect(two.picture).not.toEqual(one.picture);
    for (const { picture, materials } of [one, two]) {
      expect(readPicture(picture)).toBe(picture);
      expect([...materials].sort()).toEqual(['water', 'wood']);
      const s = summarizePicture(picture);
      expect(s.lines).toBe(2);
      // The line still crosses the square at the top and at the bottom.
      expect(s.crossings).toBe(2);
      // And the square is still closed.
      const { p } = linesOf(picture)[0];
      expect(Math.hypot(p[0] - p[p.length - 2], p[1] - p[p.length - 1])).toBeLessThan(5);
    }
  });
});
