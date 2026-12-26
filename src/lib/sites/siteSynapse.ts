/**
 * siteSynapse — fetches the pages a member is likely to open next.
 *
 * What is near the open page or the search comes from the learning engine,
 * read on this device (`siteSearch.ts`); nothing here teaches it, and what was
 * visited or searched is neither stored nor sent. Peers do see which pages are
 * asked for, so whoever is asked for a related page is asked for an unrelated
 * one too, in either order and after a random wait. Without an unrelated page
 * to hide behind, a related one isn't asked for.
 *
 * The ordinary sync fetches most pages anyway. This brings the likely ones
 * forward and brings back those let go of to save room, within the same shared
 * space for pages nobody here opened.
 */
import { shouldYieldReplication, isCallActive } from '@/lib/p2p/callActivity';
import { missingPages } from './siteStore';
import { fetchTogether } from './siteSync';

/** Unrelated pages count towards the bytes too. */
export const synapseLimits = { relatedPages: 4, roundBytes: 2 * 1024 * 1024, sessionBytes: 16 * 1024 * 1024 };
const WAIT_MS = { least: 4_000, spread: 8_000 };
const PAUSED_MS = 30_000;

let spent = 0;
let round = 0;
let timer: ReturnType<typeof setTimeout> | undefined;

/** True during a call, in a hidden tab and where the member saves data. */
function paused(): boolean {
  const { connection } = navigator as Navigator & { connection?: { saveData?: boolean } };
  return isCallActive() || shouldYieldReplication() || document.hidden || connection?.saveData === true;
}

function shuffled<T>(items: T[]): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** Get these pages ready, likeliest first, some time from now. Replaces what was still waiting. */
export function preloadSites(addresses: string[]): void {
  const mine = ++round;
  clearTimeout(timer);
  if (!addresses.length) return;
  const later = (ms: number) => { timer = setTimeout(() => void run().catch((err) => console.warn('[sites] preloading failed', err)), ms); };
  const run = async () => {
    if (paused()) { later(PAUSED_MS); return; }
    for (const pair of choose(addresses, await missingPages())) {
      if (mine !== round) return;
      if (paused()) { later(PAUSED_MS); return; }
      // Never one without the other, so nothing stops between the two.
      const got = await fetchTogether(pair.map(({ address }) => address));
      for (const { address, size } of pair) if (got.includes(address)) spent += size;
    }
  };
  later(WAIT_MS.least + Math.random() * WAIT_MS.spread);
}

type Page = { address: string; size: number };

/** Each likely page with an unrelated one, in either order. */
function choose(addresses: string[], missing: Page[]): Page[][] {
  const wanted = addresses.flatMap((address) => missing.find((page) => page.address === address) ?? []);
  const others = shuffled(missing.filter(({ address }) => !addresses.includes(address)));
  let room = Math.min(synapseLimits.roundBytes, synapseLimits.sessionBytes - spent);
  const chosen: Page[][] = [];
  for (const page of wanted) {
    if (chosen.length >= synapseLimits.relatedPages) break;
    const cover = others.findIndex(({ size }) => size + page.size <= room);
    if (cover < 0) continue;
    const [other] = others.splice(cover, 1);
    chosen.push(shuffled([page, other]));
    room -= page.size + other.size;
  }
  return shuffled(chosen);
}
