/**
 * siteSynapse — fetches the pages a member is likely to open next.
 *
 * What is near the open page or the search comes from the learning engine,
 * read on this device (`siteSearch.ts`); nothing here teaches it, and what was
 * visited or searched is neither stored nor sent. Peers do see which pages are
 * asked for, so every related page goes out with an unrelated one, in mixed
 * order and after a random wait. Without an unrelated page to hide behind, a
 * related one isn't asked for.
 *
 * The ordinary sync fetches most pages anyway. This brings the likely ones
 * forward and brings back those let go of to save room, within the same shared
 * space for pages nobody here opened.
 */
import { shouldYieldReplication, isCallActive } from '@/lib/p2p/callActivity';
import { missingPages } from './siteStore';
import { fetchAhead } from './siteSync';

/** Unrelated pages count towards the bytes too. */
export const synapseLimits = { relatedPages: 4, roundBytes: 2 * 1024 * 1024, sessionBytes: 16 * 1024 * 1024 };
const WAIT_MS = { least: 4_000, spread: 8_000 };
const PAUSED_MS = 30_000;

let spent = 0;
/** The likely pages of the next round. */
let next: string[] = [];
/** What is left of the round under way. It is always finished, after a call if need be: dropping it could leave a related page without the one that hides it. */
let left: Page[] = [];
let running = false;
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

/** Get these pages ready, likeliest first, some time from now. Replaces a round that hasn't begun. */
export function preloadSites(addresses: string[]): void {
  next = addresses;
  if (running || left.length) return;
  clearTimeout(timer);
  if (next.length) later(WAIT_MS.least + Math.random() * WAIT_MS.spread);
}

function later(ms: number): void {
  timer = setTimeout(() => void run().catch((err) => console.warn('[sites] preloading failed', err)), ms);
}

async function run(): Promise<void> {
  running = true;
  try {
    if (!left.length && !paused()) {
      const addresses = next;
      next = [];
      left = choose(addresses, await missingPages());
    }
    while (left.length && !paused()) {
      const [{ address, size }] = left.splice(0, 1);
      if (await fetchAhead(address)) spent += size;
    }
  } finally {
    running = false;
    if (left.length || next.length) later(paused() ? PAUSED_MS : WAIT_MS.least + Math.random() * WAIT_MS.spread);
  }
}

type Page = { address: string; size: number };

function choose(addresses: string[], missing: Page[]): Page[] {
  const wanted = addresses.flatMap((address) => missing.find((page) => page.address === address) ?? []);
  const others = shuffled(missing.filter(({ address }) => !addresses.includes(address)));
  let room = Math.min(synapseLimits.roundBytes, synapseLimits.sessionBytes - spent);
  const chosen: Page[] = [];
  for (const page of wanted) {
    if (chosen.length >= synapseLimits.relatedPages * 2) break;
    const cover = others.findIndex(({ size }) => size + page.size <= room);
    if (cover < 0) continue;
    const [other] = others.splice(cover, 1);
    chosen.push(page, other);
    room -= page.size + other.size;
  }
  return shuffled(chosen);
}
