import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FieldEngine } from '@/lib/uqrc/fieldEngine';
import { curvatureDeltas } from '@/lib/uqrc/fieldProjection';
import { MAX_RELATED, MAX_RESULTS, rankRelated, rankSites, readAbout, type SearchMind } from '../siteSearch';
import type { SiteListing } from '../siteStore';

const entry = (name: string, title: string, about: Partial<ReturnType<typeof readAbout>> = {}) => ({
  site: { address: `${name}~${'a'.repeat(16)}`, name, title, authorId: 'a'.repeat(16), authorName: 'Alice', version: 1, updatedAt: 1 } as SiteListing,
  about: { description: '', keywords: '', headings: '', ...about },
});
const names = (query: string, sites: ReturnType<typeof entry>[], mind: SearchMind | null = null) => rankSites(query, sites, mind).map((s) => s.name);
const mind = (over: Partial<SearchMind>): SearchMind => ({ related: () => [], curvature: () => null, ...over });

describe('what a page says about itself', () => {
  it('comes from its tags', () => {
    expect(readAbout({ html: `<!doctype html><title>Loaves</title><META NAME="Description" content="  Bread
      at home "><meta name="keywords" content="sourdough, rye"><meta property="og:title" content="Baking"><h1>Welcome</h1><p>Hi</p>` }))
      .toEqual({ description: 'Bread at home', keywords: 'sourdough, rye', headings: 'Loaves Baking Welcome' });
  });

  it('falls back to its first words, never code or buttons, and stays short', () => {
    const { description } = readAbout({ html: `<style>p{}</style><script>evil()</script><h1>Garden</h1><button>Go</button><p>Roses</p><p>and lilies</p>` });
    expect(description).toBe('Roses and lilies');
    expect(readAbout({ html: `<meta name="description" content="${'spam '.repeat(5000)}">` }).description.length).toBeLessThanOrEqual(300);
    expect(readAbout({ html: '' })).toEqual({ description: '', keywords: '', headings: '' });
  });
});

describe('ranking', () => {
  it('finds sites by title, address, description, keywords, headings and author, the title first', () => {
    const sites = [
      entry('one', 'Kitchen', { headings: 'Bread' }),
      entry('two', 'Kitchen', { description: 'All about bread.' }),
      entry('three', 'Bread'),
      entry('bread', 'Kitchen'),
      entry('four', 'Cats', { description: 'Whiskers' }),
    ];
    expect(names('BREAD', sites)).toEqual(['three', 'bread', 'two', 'one']);
    expect(names('alice', sites)).toHaveLength(5);
    expect(names('dogs', sites)).toEqual([]);
    expect(names('  ?! ', sites)).toEqual([]);
  });

  it('copes with accents, plurals, beginnings of words and small words', () => {
    const sites = [entry('one', 'Café gardens'), entry('two', 'The Who'), entry('three', '東京の写真')];
    for (const query of ['cafe', 'garden', 'gard', 'café']) expect(names(query, sites), query).toEqual(['one']);
    expect(names('the who', sites)).toEqual(['two']);
    expect(names('写真', sites)).toEqual(['three']);
    expect(names('art', [entry('one', 'Party')])).toEqual([]);
  });

  it('puts sites with more of the words first, and shows ten at most', () => {
    const many = Array.from({ length: 15 }, (_, i) => entry(`site-${i}`, `Bread ${i}`));
    const found = names('rye bread', [...many, entry('both', 'Rye bread')]);
    expect(found).toHaveLength(MAX_RESULTS);
    expect(found[0]).toBe('both');
  });

  it('counts words the engine has learned belong together, below the word itself', () => {
    const sites = [entry('tides', 'Tides'), entry('ocean', 'Ocean'), entry('cats', 'Cats')];
    const learned = mind({ related: (word) => (word === 'ocean' ? [{ word: 'tides', tension: 0.8 }] : []) });
    expect(names('ocean', sites, learned)).toEqual(['ocean', 'tides']);
    expect(names('ocean', sites)).toEqual(['ocean']);
  });

  it('puts the smoother of equal matches first, but never a rough match before a clear one', () => {
    const bends: Record<string, number> = { rough: 9, smooth: 1, middle: 5 };
    const curvature = (texts: string[]) => texts.map((t) => bends[t.split(' ')[1]]);
    const equal = [entry('a-one', 'Bread rough'), entry('b-two', 'Bread smooth'), entry('c-three', 'Bread middle')];
    expect(names('bread', equal, mind({ curvature }))).toEqual(['b-two', 'c-three', 'a-one']);
    const unequal = [entry('titled', 'Bread rough'), entry('described', 'Food smooth', { description: 'bread' })];
    expect(names('bread', unequal, mind({ curvature }))).toEqual(['titled', 'described']);
  });

  it("reads the real field without changing it, and does without one that hasn't warmed up", () => {
    const field = new FieldEngine();
    expect(curvatureDeltas(['garden'], field)).toBeNull();
    for (let i = 0; i < 60; i++) (field as unknown as { tickOnce(): void }).tickOnce();
    field.inject('garden roses', { amplitude: 1 });
    const before = JSON.stringify(field.cloneSnapshot());
    const deltas = curvatureDeltas(['garden', 'bread ovens', 'garden'], field)!;
    expect(deltas.every(Number.isFinite)).toBe(true);
    expect(deltas[0]).toBe(deltas[2]);
    expect(deltas[0]).not.toBe(deltas[1]);
    expect(JSON.stringify(field.cloneSnapshot())).toBe(before);
  });
});

describe('related sites', () => {
  const by = (n: number, item: ReturnType<typeof entry>) => ({ ...item, site: { ...item.site, authorId: String(n).repeat(16) } });
  const near = (sites: ReturnType<typeof entry>[], m: SearchMind | null = null) => rankRelated(sites[0].site.address, sites, m).map((s) => s.name);

  it('share telling words, or words the engine has learned belong together', () => {
    const sites = [
      entry('roses', 'Growing roses', { description: 'Soil and pruning' }),
      by(1, entry('garden', 'Roses in winter')),
      by(2, entry('soil', 'Compost', { description: 'Better soil, less pruning' })),
      by(3, entry('chance', 'Cooking', { description: 'Clean the soil off' })),
      by(4, entry('bloom', 'Petals and thorns')),
    ];
    expect(near(sites)).toEqual(['soil', 'garden']);
    const related = (word: string) => ({ growing: [{ word: 'petals', tension: 1 }], roses: [{ word: 'thorns', tension: 0.9 }] })[word] ?? [];
    expect(near(sites, mind({ related }))).toContain('bloom');
    expect(rankRelated('nowhere', sites, null)).toEqual([]);
  });

  it('give no room to one author, stuffed keywords or words everyone uses', () => {
    const sites = [
      entry('roses', 'Roses page'),
      ...Array.from({ length: 3 }, (_, i) => by(1, entry(`mine-${i}`, 'Roses'))),
      by(2, entry('stuffed', 'Buy now', { keywords: 'one two three four five six seven eight nine ten roses' })),
      ...Array.from({ length: 6 }, (_, i) => by(i + 3, entry(`other-${i}`, `Page ${i}`))),
    ];
    expect(near(sites)).toEqual(['mine-0', 'mine-1']);
    const many = [sites[0], ...Array.from({ length: 9 }, (_, i) => by(i + 1, entry(`r-${i}`, 'Roses')))];
    // Ten sites out of ten say roses, so it links nothing here.
    expect(near(many)).toEqual([]);
    const mixed = [...many.slice(0, 8), ...Array.from({ length: 30 }, (_, i) => entry(`x-${i}`, `Cats${i}`))];
    expect(near(mixed)).toHaveLength(MAX_RELATED);
  });
});

describe('searchSites', () => {
  beforeEach(() => { vi.resetModules(); vi.stubGlobal('indexedDB', new IDBFactory()); vi.stubGlobal('BroadcastChannel', undefined); });

  it('reads the newest page held here, and forgets a site taken down', async () => {
    const me = 'b'.repeat(16);
    vi.doMock('@/lib/auth', () => ({ getCurrentUser: () => ({ id: me, username: 'bea' }) }));
    vi.doMock('@/lib/p2p/contentLifecycle', () => ({ isAccountRetired: async () => false, onAccountRetired: () => () => {} }));
    vi.doMock('@/lib/p2p/identityProof', async (original) => ({
      ...(await original<typeof import('@/lib/p2p/identityProof')>()),
      proveAs: async (_id: string, _text: string, signedAt: string) => ({ publicKey: 'k', signedAt, signature: `s${signedAt}` }),
    }));
    const semantic = { related: () => [] };
    vi.doMock('@/lib/p2p/sharedNeuralEngine', () => ({
      getSharedNeuralEngine: () => ({ getDualLearning: () => ({ languageLearner: { semantic } }) }),
      getSharedFieldEngine: () => ({ isWarmedUp: () => false }),
    }));
    const [{ publishSite, removeSite }, { searchSites }] = await Promise.all([import('../siteStore'), import('../siteSearch')]);
    const publish = (html: string) => publishSite({ address: 'loaves', content: { title: 'Loaves', html, css: '', js: '' } });

    expect((await publish('<meta name="description" content="Sourdough at home">')).ok).toBe(true);
    expect(await searchSites('sourdough')).toMatchObject([{ name: 'loaves', title: 'Loaves', description: 'Sourdough at home' }]);
    await publish('<meta name="description" content="Rye at home">');
    expect(await searchSites('sourdough')).toEqual([]);
    expect(await searchSites('rye')).toHaveLength(1);
    await removeSite('loaves');
    expect(await searchSites('rye')).toEqual([]);
  });
});
