/**
 * A game in the arcade, as its author lists it.
 *
 * A listing is an ordinary peer site: signed, synced, blocked and taken down
 * like any other (`src/lib/sites/`). What makes it a game is a mark in its
 * HTML, as for hosted pages, so devices on older releases keep it, pass it on
 * and show the small store page in it.
 *
 * The game itself is not in the listing. A free one may be a page its author
 * has published, played as it is there. Any other is a copy known by its hash,
 * which travels apart (`copyLink.ts`): to anybody when it is free, and only to
 * those who have one coming when it is for sale.
 */
import type { SiteContent } from '@/lib/sites/siteDocument';
import { MIN_LISTING_PRICE, MAX_LISTING_PRICE } from '@/lib/world/landListings';

export const BLURB_MAX = 400;
/** The picture on the cabinet, as a data address. It is part of the signed page, so it has to stay small. */
export const COVER_MAX_CHARS = 90_000;
/** The game as one HTML page, in bytes. */
export const GAME_MAX_BYTES = 2_000_000;
const CASH_URL_MAX = 300;

export interface CopyInfo {
  /** SHA-256 and bytes of the game as one HTML page. */
  hash: string;
  size: number;
  /** The device of the author, which gives copies out. */
  host: string;
}

export interface GameListing {
  blurb: string;
  copy?: CopyInfo;
  /** In place of a copy, for a free game: the page by the same author that is the game. */
  page?: string;
  /** What a copy costs in SWARM, when it can be bought so. */
  priceSwarm?: number;
  /** Where the author sells copies for money, and what they say it costs. SWARM has no part in that sale. */
  cash?: { price: string; url: string };
  /** A page by the same author that anybody can try first. */
  demo?: string;
}

export interface ArcadeGame extends GameListing {
  /** `name~authorId` */
  address: string;
  authorId: string;
  authorName: string;
  title: string;
  cover: string;
  updatedAt: number;
}

const PEER_ID = /^peer-[a-zA-Z0-9_-]{1,120}$/;
const HASH = /^[0-9a-f]{64}$/;
const ADDRESS = /^[a-z0-9-]{3,32}~[0-9a-f]{16}$/;
const MARK = /^<meta name="swarm-game" content="([A-Za-z0-9%._~!*'()-]{1,8000})">/;
const COVER = /^data:image\/(?:webp|png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/;
const COVER_TAG = /<img id="cover" src="([^"]*)"/;

export const isGameAddress = (address: string): boolean => ADDRESS.test(address);
export const isCover = (cover: string): boolean => cover.length <= COVER_MAX_CHARS && COVER.test(cover);
export const isForSale = (game: Pick<GameListing, 'priceSwarm' | 'cash'>): boolean => game.priceSwarm !== undefined || !!game.cash;

/** A price in whole hundredths of SWARM within the market's limits, or null. */
export function swarmPrice(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return value >= MIN_LISTING_PRICE && value <= MAX_LISTING_PRICE && Math.round(value * 100) / 100 === value ? value : null;
}

/** An address of a shop, or null. Only https, and nothing that hides where it leads. */
export function cashUrl(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > CASH_URL_MAX) return null;
  try {
    const url = new URL(value.trim());
    return url.protocol === 'https:' && !url.username && !url.password && url.hostname.includes('.') ? url.href : null;
  } catch { return null; }
}

/** `4.99` as the author typed it, or null. */
export const cashPrice = (value: unknown): string | null =>
  (typeof value === 'string' && /^\d{1,6}(\.\d{2})?$/.test(value) && Number(value) > 0 ? value : null);

/** The listing in a page rebuilt field by field, or null when the page isn't a game. Whoever made it is not trusted. */
export function readListing(content: SiteContent): (GameListing & { cover: string }) | null {
  const mark = MARK.exec(content.html)?.[1];
  if (!mark) return null;
  let raw: Record<string, unknown>;
  try { raw = JSON.parse(decodeURIComponent(mark)) ?? {}; } catch { return null; }
  const { blurb, copy, page, priceSwarm, cash, demo } = raw;
  if (typeof blurb !== 'string' || blurb.length > BLURB_MAX) return null;
  const listing: GameListing = { blurb };
  if (page !== undefined) {
    if (typeof page !== 'string' || !ADDRESS.test(page) || copy !== undefined || priceSwarm !== undefined || cash !== undefined) return null;
    listing.page = page;
  } else {
    const { hash, size, host } = (copy ?? {}) as Record<string, unknown>;
    if (typeof hash !== 'string' || !HASH.test(hash) || typeof host !== 'string' || !PEER_ID.test(host)) return null;
    if (!Number.isInteger(size) || (size as number) < 1 || (size as number) > GAME_MAX_BYTES) return null;
    listing.copy = { hash, size: size as number, host };
  }
  if (priceSwarm !== undefined) {
    const price = swarmPrice(priceSwarm);
    if (price === null) return null;
    listing.priceSwarm = price;
  }
  if (cash !== undefined) {
    const said = (cash ?? {}) as Record<string, unknown>;
    const price = cashPrice(said.price);
    const url = cashUrl(said.url);
    if (!price || !url) return null;
    listing.cash = { price, url };
  }
  if (typeof demo === 'string' && ADDRESS.test(demo)) listing.demo = demo;
  const cover = COVER_TAG.exec(content.html)?.[1] ?? '';
  return { ...listing, cover: isCover(cover) ? cover : '' };
}

const escaped = (text: string) => text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

export const priceLine = ({ priceSwarm, cash }: Pick<GameListing, 'priceSwarm' | 'cash'>): string =>
  [priceSwarm !== undefined && `${priceSwarm.toLocaleString()} SWARM`, cash && `$${cash.price}`].filter(Boolean).join(' or ') || 'Free';

/** The page that is published for a game. */
export function listingPage(title: string, cover: string, listing: GameListing): SiteContent {
  if (listing.copy && !PEER_ID.test(listing.copy.host)) throw new Error('This device has no peer id yet.');
  const mark = encodeURIComponent(JSON.stringify(listing));
  return {
    title,
    html: `<meta name="swarm-game" content="${mark}">\n<meta name="description" content="${escaped(listing.blurb || 'A game in the arcade.')}">\n<main>\n  ${isCover(cover) ? `<img id="cover" src="${cover}" alt="">\n  ` : ''}<h1>${escaped(title)}</h1>\n  <p>${escaped(listing.blurb)}</p>\n  <p>${priceLine(listing)}. Play it in the arcade above the bar. Update SWARM if you don't see it there.</p>\n</main>`,
    css: 'body { margin: 0; min-height: 100vh; display: grid; place-items: center; font-family: system-ui, sans-serif; text-align: center; color: #fff; background: #160b2e; }\n\nmain { padding: 1rem; max-width: 32rem; }\n\nimg { max-width: 100%; border-radius: 0.5rem; }',
    js: '',
  };
}
