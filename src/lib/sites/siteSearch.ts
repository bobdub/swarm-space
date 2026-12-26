/**
 * siteSearch — finds members' sites by what they say about themselves.
 *
 * Every peer passes on the sites it knows, so the search reads the copies on
 * this device and what is typed never leaves it. Words choose which sites
 * match; the learning engine then helps in two ways. Words it has learned
 * belong together also count as a weaker match, and among sites that match
 * about equally the one that bends its field least comes first. The engine is
 * only read here: neither the search nor a stranger's page teaches it.
 *
 * The same reading finds the sites related to an open one (`relatedSites`).
 */
import { SEMANTIC_STOP_WORDS } from '@/lib/uqrc/semanticBasins';
import type { SiteContent } from './siteDocument';
import { getSite, heldPage, listKnownSites, type SiteListing } from './siteStore';

export const MAX_RESULTS = 10;

/** What a page says about itself, for search and for the result shown. */
export interface SiteAbout {
  /** From the page's description tags, else its first words. */
  description: string;
  /** From its keywords tag. */
  keywords: string;
  /** Its headings, and any title it gives beside the site's own. */
  headings: string;
}

export interface SiteResult extends SiteListing { description: string }

/** What search asks of the learning engine. */
export interface SearchMind {
  /** Words learned to belong with this one, each with how strongly (0 to 1). */
  related(word: string): { word: string; tension: number }[];
  /** How much each text would bend the field (lower is smoother), or null when it can't tell yet. */
  curvature(texts: string[]): number[] | null;
}

const DESCRIPTION_MAX = 300;
const WORDS_MAX = 600;
const NOTHING: SiteAbout = { description: '', keywords: '', headings: '' };

const tidy = (text: string, max: number) => text.replace(/\s+/g, ' ').trim().slice(0, max).trim();

/** Reads the tags a search engine would. The page is only parsed: nothing in it runs or loads. */
export function readAbout({ html }: Pick<SiteContent, 'html'>): SiteAbout {
  const page = new DOMParser().parseFromString(html, 'text/html');
  const tags = new Map<string, string>();
  for (const meta of page.querySelectorAll('meta[content]')) {
    const name = (meta.getAttribute('name') ?? meta.getAttribute('property') ?? '').toLowerCase();
    const value = tidy(meta.getAttribute('content') ?? '', WORDS_MAX);
    if (value && !tags.has(name)) tags.set(name, value);
  }
  const headings = [page.title, tags.get('og:title'), tags.get('twitter:title'), ...Array.from(page.querySelectorAll('h1, h2, h3'), (h) => h.textContent)];
  const described = tags.get('description') ?? tags.get('og:description') ?? tags.get('twitter:description');
  return {
    description: tidy(described ?? firstWords(page), DESCRIPTION_MAX),
    keywords: tags.get('keywords') ?? '',
    headings: tidy(headings.filter(Boolean).join(' '), WORDS_MAX),
  };
}

/** The first text a reader meets, headings and controls apart. */
function firstWords(page: Document): string {
  const walker = page.createTreeWalker(page.body, NodeFilter.SHOW_TEXT);
  let text = '';
  while (text.length < DESCRIPTION_MAX && walker.nextNode()) {
    const part = walker.currentNode.textContent?.trim();
    if (part && !walker.currentNode.parentElement?.closest('script, style, noscript, template, h1, h2, h3, nav, button, select')) text += `${part} `;
  }
  return text;
}

// ── Matching ─────────────────────────────────────────────────────────────

/** Lower case and without accents, so `cafe` finds `Café`. */
const wordsOf = (text: string): string[] =>
  text.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

/** The words worth looking for. A search made only of small words keeps them. */
function searchWords(query: string): string[] {
  const all = [...new Set(wordsOf(query))].slice(0, 12);
  const telling = all.filter((word) => !SEMANTIC_STOP_WORDS.has(word));
  return telling.length ? telling : all;
}

/** How well one written word answers the word looked for, 0 to 1. */
function wordFit(wanted: string, written: string): number {
  if (written === wanted) return 1;
  if (wanted.length >= 2 && written.startsWith(wanted)) return 0.75;
  // `gardens` finds `garden`.
  if (written.length >= 4 && wanted.startsWith(written) && wanted.length - written.length <= 2) return 0.75;
  // Scripts such as Chinese and Japanese put no spaces between words.
  if (/[^\p{ASCII}]/u.test(wanted) && written.includes(wanted)) return 0.75;
  return 0;
}

interface Field { words: string[]; weight: number }

const best = (wanted: string, fields: Field[]): number =>
  Math.max(0, ...fields.map(({ words, weight }) => weight * Math.max(0, ...words.map((word) => wordFit(wanted, word)))));

/** How well these texts answer a search, 0 to 1, by the words alone. For what isn't a site. */
export function textMatch(query: string, texts: { text: string | undefined; weight: number }[]): number {
  const wanted = searchWords(query);
  if (!wanted.length) return 0;
  const fields = texts.map(({ text, weight }) => ({ words: wordsOf(text ?? ''), weight }));
  return wanted.reduce((sum, word) => sum + best(word, fields), 0) / wanted.length;
}

const RELATED_WEIGHT = 0.5;
/** Small enough that smoothness never puts a word found in a description before the same word in a title. */
const SMOOTH_SHARE = 0.2;

type Known = { site: SiteListing; about: SiteAbout };
type Match = Known & { match: number; telling: string[] };
type Wanted = { word: string; related: { word: string; tension: number }[] };

/** How well these fields answer the words, summed over the words. */
const answers = (wanted: Wanted[], fields: Field[]): number => wanted.reduce((sum, { word, related }) => sum + Math.max(
  best(word, fields),
  ...related.map((near) => near.tension * RELATED_WEIGHT * best(near.word, fields)),
), 0);

/** The field reads eight words of a text, so these are its most telling ones. */
const tellingWords = (...texts: string[][]): string[] =>
  [...new Set(texts.flat())].filter((word) => !SEMANTIC_STOP_WORDS.has(word)).slice(0, 8);

/** Best match first; among about equal ones, the smoothest. */
function inOrder(matches: Match[], mind: SearchMind | null): Match[] {
  // Per word, or a page with little to say would always seem the smoothest.
  const bends = mind?.curvature(matches.map(({ telling }) => telling.join(' ')))
    ?.map((bend, i) => bend / Math.max(1, matches[i].telling.length));
  const low = Math.min(...(bends ?? [0]));
  const span = Math.max(...(bends ?? [0])) - low;
  const smoothness = (i: number) => (bends && span > 0 ? 1 - (bends[i] - low) / span : 1);
  return matches
    .map((found, i) => ({ found, score: found.match * (1 - SMOOTH_SHARE) + smoothness(i) * SMOOTH_SHARE }))
    .sort((a, b) => b.score - a.score || b.found.site.updatedAt - a.found.site.updatedAt)
    .map(({ found }) => found);
}

const shown = ({ site, about }: Match): SiteResult => ({ ...site, description: about.description });

/** The best matches first, at most `MAX_RESULTS`. */
export function rankSites(query: string, sites: Known[], mind: SearchMind | null): SiteResult[] {
  const wanted = searchWords(query).map((word) => ({ word, related: mind?.related(word) ?? [] }));
  if (!wanted.length) return [];

  const matches = sites.flatMap(({ site, about }) => {
    const title = wordsOf(site.title);
    const description = wordsOf(about.description);
    const keywords = wordsOf(about.keywords);
    const fields: Field[] = [
      { words: title, weight: 1 },
      { words: wordsOf(site.name), weight: 0.9 },
      { words: description, weight: 0.7 },
      { words: keywords, weight: 0.7 },
      { words: wordsOf(about.headings), weight: 0.6 },
      { words: wordsOf(site.authorName), weight: 0.5 },
    ];
    const total = answers(wanted, fields);
    if (!total) return [];
    return [{ site, about, match: total / wanted.length, telling: tellingWords(title, keywords, description) }];
  });
  return inOrder(matches, mind).slice(0, MAX_RESULTS).map(shown);
}

export const MAX_RELATED = 5;
/** One author can't fill the list by writing the same words into many pages. */
const MAX_RELATED_PER_AUTHOR = 2;
/** About one word shared in both titles, or two elsewhere: less is chance. */
const RELATED_MIN = 0.9;

/** The sites most like this one. Each page is judged by its few most telling words, so a long list of keywords gains nothing. */
export function rankRelated(address: string, sites: Known[], mind: SearchMind | null): SiteResult[] {
  const read = sites.map(({ site, about }) => {
    const title = wordsOf(site.title);
    return { site, about, title, telling: tellingWords(title, wordsOf(about.keywords), wordsOf(about.description)) };
  });
  const here = read.find(({ site }) => site.address === address);
  if (!here) return [];
  // A word that a quarter of the sites use, such as "page", links nothing.
  const uses = (word: string) => read.filter(({ telling }) => telling.includes(word)).length;
  const wanted = here.telling
    .filter((word) => uses(word) <= Math.max(4, read.length / 4))
    .map((word) => ({ word, related: mind?.related(word) ?? [] }));
  const matches = read.flatMap(({ site, about, title, telling }) => {
    if (site.address === address) return [];
    const match = answers(wanted, [{ words: title, weight: 1 }, { words: telling, weight: 0.7 }]);
    return match >= RELATED_MIN ? [{ site, about, match, telling }] : [];
  });
  const byAuthor = new Map<string, number>();
  return inOrder(matches, mind).filter(({ site: { authorId } }) => {
    const count = (byAuthor.get(authorId) ?? 0) + 1;
    byAuthor.set(authorId, count);
    return count <= MAX_RELATED_PER_AUTHOR;
  }).slice(0, MAX_RELATED).map(shown);
}

// ── Searching ────────────────────────────────────────────────────────────

/** By address, what the page held here says, until that page changes. */
const read = new Map<string, { hash: string; about: SiteAbout }>();

async function aboutSite(address: string): Promise<SiteAbout> {
  const hash = heldPage(address);
  const known = read.get(address);
  if (hash && known?.hash === hash) return known.about;
  const site = hash ? await getSite(address) : null;
  if (!site) return NOTHING;
  const about = readAbout(site.content);
  const titles = (site.content.pages ?? []).map(({ title }) => title);
  about.headings = tidy([about.headings, ...titles].join(' '), WORDS_MAX);
  read.set(address, { hash: site.head.hash, about });
  return about;
}

/** The app's own learning engine, or null when it can't be had: words alone still find sites. */
async function learningEngine(): Promise<SearchMind | null> {
  try {
    const [{ getSharedNeuralEngine, getSharedFieldEngine }, { curvatureDeltas }] = await Promise.all([
      import('@/lib/p2p/sharedNeuralEngine'),
      import('@/lib/uqrc/fieldProjection'),
    ]);
    const { semantic } = getSharedNeuralEngine().getDualLearning().languageLearner;
    const field = getSharedFieldEngine();
    return { related: (word) => semantic.related(word), curvature: (texts) => curvatureDeltas(texts, field) };
  } catch (err) {
    console.warn('[sites] searching without the learning engine', err);
    return null;
  }
}

/** Every site this device has heard of with what its page says, and the learning engine to read them by. */
async function everything(): Promise<{ mind: SearchMind | null; sites: Known[] }> {
  const [mind, known] = await Promise.all([learningEngine(), listKnownSites()]);
  const sites: Known[] = [];
  for (const site of known) sites.push({ site, about: await aboutSite(site.address) });
  const live = new Set(known.map(({ address }) => address));
  for (const address of read.keys()) if (!live.has(address)) read.delete(address);
  return { mind, sites };
}

/** The members' sites that best answer `query`, out of every one this device has heard of. */
export async function searchSites(query: string): Promise<SiteResult[]> {
  if (!wordsOf(query).length) return [];
  const { mind, sites } = await everything();
  return rankSites(query, sites, mind);
}

/** The sites most like the one at this full address, found on this device alone. */
export async function relatedSites(address: string): Promise<SiteResult[]> {
  const { mind, sites } = await everything();
  return rankRelated(address, sites, mind);
}
