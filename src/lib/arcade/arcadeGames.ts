/**
 * The games this device knows of: the listings among the sites peers have
 * brought. Read when somebody first looks, and again as sites come and go.
 */
import { useEffect, useSyncExternalStore } from 'react';
import { getSite, heldPage, listKnownSites, subscribeSites, type SwarmSite } from '@/lib/sites/siteStore';
import { readListing, type ArcadeGame } from './gameListing';

/** Sites arrive in bursts. */
const SETTLE_MS = 250;

/** By address, what the page held here is, until that page changes. */
const seen = new Map<string, { hash: string; game: ArcadeGame | null }>();
let games: readonly ArcadeGame[] | null = null;
const listeners = new Set<() => void>();
let reading: Promise<void> | null = null;
let again = false;
let watching = false;
let timer: ReturnType<typeof setTimeout> | undefined;

export function gameIn({ address, authorId, authorName, updatedAt, content }: SwarmSite): ArcadeGame | null {
  const listing = readListing(content);
  if (!listing) return null;
  const { demo, ...rest } = listing;
  // A listing speaks for its author only, so the pages it names have to be theirs.
  const theirs = (page: string) => page.endsWith(`~${authorId}`);
  if (rest.page && !theirs(rest.page)) return null;
  return { ...rest, ...(demo && theirs(demo) && { demo }), address, authorId, authorName, title: content.title, updatedAt };
}

async function read(): Promise<void> {
  const known = await listKnownSites();
  const found: ArcadeGame[] = [];
  for (const { address } of known) {
    const hash = heldPage(address);
    if (!hash) continue;
    let entry = seen.get(address);
    if (entry?.hash !== hash) {
      const site = await getSite(address);
      if (!site) continue;
      entry = { hash: site.head.hash, game: gameIn(site) };
      seen.set(address, entry);
    }
    if (entry.game) found.push(entry.game);
  }
  const live = new Set(known.map(({ address }) => address));
  for (const address of seen.keys()) if (!live.has(address)) seen.delete(address);
  const same = games?.length === found.length && found.every((game, i) => games![i] === game);
  if (same) return;
  games = found;
  for (const fn of [...listeners]) fn();
}

/** One reading at a time; a change meanwhile makes for another. */
function refresh(): Promise<void> {
  again = true;
  reading ??= (async () => {
    try { while (again) { again = false; await read(); } } finally { reading = null; }
  })();
  return reading;
}

function watch(): void {
  if (!watching) {
    watching = true;
    subscribeSites(() => {
      clearTimeout(timer);
      timer = setTimeout(() => { void refresh().catch((err) => console.warn('[arcade] games could not be read', err)); }, SETTLE_MS);
    });
  }
  if (!games) void refresh().catch((err) => console.warn('[arcade] games could not be read', err));
}

const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
const current = () => games;

/** Every game known here, the last changed first, or null until they have been read. Nothing is read while `looking` is false. */
export function useArcadeGames(looking = true): readonly ArcadeGame[] | null {
  useEffect(() => { if (looking) watch(); }, [looking]);
  return useSyncExternalStore(subscribe, current, current);
}
