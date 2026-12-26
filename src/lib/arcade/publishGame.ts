/** Putting a game in the arcade, changing it, and taking it out. */
import { getCurrentUser } from '@/lib/auth';
import { loadOrCreateNodeId } from '@/lib/p2p/nodeIdentity';
import { isGuestUser } from '@/lib/preview/guestAccess';
import { networkNow } from '@/lib/time/networkClock';
import { composeSiteDocument, SITE_TITLE_MAX, siteAddressProblem, suggestSiteAddress } from '@/lib/sites/siteDocument';
import type { SiteDraft } from '@/lib/sites/siteDrafts';
import { mediaUrls } from '@/lib/sites/siteMedia';
import { hashBytes, parseSiteTarget, siteAddress } from '@/lib/sites/siteRecord';
import { findSites, getSite, headOf, publishSite, removeSite } from '@/lib/sites/siteStore';
import { getOwnGame, saveOwnGame } from './arcadeStore';
import { gameProblem } from './gameFile';
import { BLURB_MAX, cashPrice, cashUrl, isCover, isGameAddress, listingPage, readListing, swarmPrice, type GameListing } from './gameListing';

export interface GameEntry {
  /** The full address when an existing game is changed. */
  address?: string;
  title: string;
  blurb: string;
  cover: string;
  /** The game as one HTML page; left out to keep the present one. */
  html?: string;
  /** Or a page of theirs that is the game, when it is free. */
  page?: string;
  priceSwarm?: number;
  cash?: { price: string; url: string };
  demo?: string;
}

/** Why this can't go in the arcade, in words for its author, or null when it can. */
export function entryProblem({ title, blurb, cover, html, page, priceSwarm, cash, demo, address }: GameEntry): string | null {
  if (!title.trim()) return 'Give your game a name.';
  if (title.length > SITE_TITLE_MAX) return `Keep the name to ${SITE_TITLE_MAX} characters.`;
  if (blurb.length > BLURB_MAX) return `Keep the description to ${BLURB_MAX} characters.`;
  if (cover && !isCover(cover)) return 'That picture can’t be used.';
  if (html === undefined && !page && !address) return 'Add the game itself.';
  if (page && (!isGameAddress(page) || priceSwarm !== undefined || cash)) return 'Everybody can open a published page, so it can only be a free game. To sell a game, add its files or a draft.';
  if (html !== undefined) { const wrong = gameProblem(html); if (wrong) return wrong; }
  if (priceSwarm !== undefined && swarmPrice(priceSwarm) === null) return 'Enter a price from 0.01 to 1,000,000 SWARM, with at most two decimals.';
  if (cash && !cashPrice(cash.price)) return 'Enter the dollar price as a number, such as 4.99.';
  if (cash && !cashUrl(cash.url)) return 'Enter the full address where you sell it, starting with https://.';
  if (demo !== undefined && !isGameAddress(demo)) return 'That demo can’t be used.';
  return null;
}

/**
 * A short address nobody known here uses: from the title, with a number when it
 * is taken. One of the author's own that was taken down isn't used again,
 * because whoever bought that game has a copy of it coming, not of this one.
 */
async function freeName(title: string, authorId: string): Promise<string> {
  const base = suggestSiteAddress(title).slice(0, 27).replace(/-+$/, '');
  const start = siteAddressProblem(base) ? 'game' : base;
  for (let n = 1; ; n++) {
    const name = n > 1 ? `${start}-${n}` : start;
    if (!(await findSites(name)).length && !headOf(siteAddress({ name, authorId }))) return name;
  }
}

/** Sign the listing and keep the game here, ready to give out. Gives its full address, or throws with words for the author. */
export async function publishGame(entry: GameEntry): Promise<string> {
  const problem = entryProblem(entry);
  if (problem) throw new Error(problem);
  const user = getCurrentUser();
  if (!user || isGuestUser(user)) throw new Error('Sign in with an account to add a game.');
  const known = entry.address ? await getOwnGame(entry.address, user.id) : undefined;
  const { page, priceSwarm, cash, demo } = entry;
  const html = page ? undefined : entry.html ?? known?.html;
  if (!page && html === undefined) throw new Error('The game itself is on the device you added it from. Add it again to give it out from here.');
  const bytes = new TextEncoder().encode(html ?? '');
  const hash = await hashBytes(bytes);
  const listing: GameListing = {
    blurb: entry.blurb.trim(),
    ...(page ? { page } : { copy: { hash, size: bytes.length, host: `peer-${loadOrCreateNodeId()}` } }),
    ...(priceSwarm !== undefined && { priceSwarm }), ...(cash && { cash: { price: cash.price, url: cashUrl(cash.url)! } }), ...(demo && { demo }),
  };
  const name = entry.address ?? await freeName(entry.title, user.id);
  const target = parseSiteTarget(name)!;
  const address = siteAddress({ name: target.name, authorId: user.id });
  const before = entry.address && await getSite(address);
  // The game first: a listing must never be out before there is something to give for it.
  if (html !== undefined) await saveOwnGame({ address, owner: user.id, html, hash, priceSwarm: priceSwarm ?? null }, networkNow());
  const result = await publishSite({ address: name, content: listingPage(entry.title.trim(), entry.cover, listing) });
  if (!result.ok) {
    const old = before ? readListing(before.content) : null;
    if (known && old) await saveOwnGame({ ...known, priceSwarm: old.priceSwarm ?? null }, networkNow());
    throw new Error(result.message);
  }
  return result.site.address;
}

/** Take a game out of the arcade. Copies people have stay theirs, and buyers can still fetch the one they paid for. */
export async function removeGame(address: string): Promise<void> {
  const result = await removeSite(address);
  if (!result.ok) throw new Error(result.message);
}

/** A draft from the site editor as a game: everything its first page shows is put inside it. */
export const draftAsGame = async ({ content }: Pick<SiteDraft, 'content'>): Promise<string> =>
  composeSiteDocument(content, await mediaUrls(content.media));
