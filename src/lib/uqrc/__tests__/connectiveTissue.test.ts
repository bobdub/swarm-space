import { describe, expect, it } from 'vitest';
import { ConnectiveTissue } from '../connectiveTissue';
import { contentWords } from '../semanticBasins';

export const tissueLines = [
  'As lanterns glow softly, the village remembers stars.',
  'As rivers carry silver, boats seek harbours.',
  'As gardens bloom gently, bees gather nectar.',
  'As mountains hold snow, clouds drift north.',
];

describe('local connective tissue', () => {
  it('recognizes as fanout only after four distinct paths, never repeat spikes', () => {
    const tissue = new ConnectiveTissue();
    for (let i = 0; i < 20; i++) tissue.observe(tissueLines[0]);
    expect(tissue.hasFanout('as')).toBe(false);
    tissueLines.slice(1, 3).forEach(line => tissue.observe(line));
    expect(tissue.hasFanout('as')).toBe(false);
    tissue.observe(tissueLines[3]);
    expect(tissue.hasFanout('as')).toBe(true);
    expect(tissue.hasFanout('lanterns')).toBe(false);
  });
  it('restores local syntax evidence without a vocabulary digest', () => {
    const tissue = new ConnectiveTissue();
    tissueLines.forEach(line => tissue.observe(line));
    const restored = new ConnectiveTissue();
    restored.restore(tissue.serialize());
    expect(restored.hasFanout('as')).toBe(true);
    restored.restore([['ocean', [['water', 'blue']]], ['as', [null, [12]]]]);
    expect(restored.hasFanout('ocean')).toBe(false);
  });
  it('keeps connective prefixes out of semantic topics without erasing nouns', () => {
    expect(contentWords('While lanterns glow beneath clouds')).toEqual(['lanterns', 'glow', 'clouds']);
  });
});