import { describe, expect, it } from 'vitest';
import { EMBER_RELICS, SONGS, isYouTube, metresToRelic, poemLinks, relicPlaces } from '../emberIsle/emberRelics';
import { RELIC_POEMS } from '../emberIsle/relicPoems';
import { groundElevationAt } from '../groundHeight';

const titles = [...new Set(EMBER_RELICS.flatMap((r) => r.poems))];

describe("the relics of Ember's Brew", () => {
  it('shows every poem of Embers Relics somewhere, and only poems it has', () => {
    expect(titles.sort()).toEqual(Object.keys(RELIC_POEMS).sort());
    for (const [title, stanzas] of Object.entries(RELIC_POEMS)) {
      expect(stanzas.length, title).toBeGreaterThan(2);
      for (const s of stanzas) expect(s.trim(), title).not.toBe('');
    }
  });

  it("keeps the poems' words as they were written", () => {
    // Its author's own spelling: never tidied.
    expect(RELIC_POEMS['The Kettle'][3]).toBe('Its said he still walks the paths -\nHis kettle and cups in his grasp,\nAnd one day he may just ask -\nYour soul as tea into his waiting glass.');
    expect(RELIC_POEMS['A Fresh Stream'].join('\n')).toContain('an essance of all');
  });

  it('leads to its page on Wattpad, and to a song only once there is one on YouTube', () => {
    for (const t of titles) {
      const l = poemLinks(t);
      expect(l.url).toMatch(/^https:\/\/www\.wattpad\.com\/\d+$/);
      expect(l.song).toBe(SONGS[t] ?? null);
    }
    expect(new Set(titles.map((t) => poemLinks(t).url)).size).toBe(titles.length);
    for (const good of ['https://www.youtube.com/watch?v=x', 'https://youtu.be/x', 'https://music.youtube.com/watch?v=x']) expect(isYouTube(good)).toBe(true);
    for (const bad of ['http://youtube.com/x', 'https://youtube.com.example.com/x', 'javascript:alert(1)', 'youtube']) expect(isYouTube(bad)).toBe(false);
  });

  it('puts each relic on the ground or a floor, in reach of somebody beside it', () => {
    expect(new Set(EMBER_RELICS.map((r) => r.id)).size).toBe(EMBER_RELICS.length);
    for (const r of EMBER_RELICS) {
      const p = relicPlaces().get(r.id)!, ground = groundElevationAt(p.normal);
      expect(p.elevation - ground, r.id).toBeGreaterThan(0);
      expect(p.elevation - ground, r.id).toBeLessThan(3.4);
      expect(metresToRelic(r.id, p.normal, p.elevation - 1)).toBeLessThan(0.01);
      expect(metresToRelic(r.id, p.normal, p.elevation + 5)).toBe(Infinity);
    }
  });
});
