/**
 * openLiveSite — shows a member the real page they just published, in a view
 * of its own beside the editor: a tab on the web, a window in Swarm Browser,
 * the sandboxed screen on Android.
 */
import { phoneSites } from './phoneSites';
import { composeSiteDocument } from './siteDocument';
import { guardSiteDocument } from './siteSandbox';
import { mediaUrls } from './siteMedia';
import type { SwarmSite } from './siteStore';

const viewLock = (address: string) => `swarm-site-view:${address}`;

/** Held while a view shows this site, in any tab or window. Returns how to let go. */
export function markSiteView(address: string): () => void {
  const done = new AbortController();
  navigator.locks?.request(viewLock(address), { mode: 'shared' }, () => new Promise<void>((resolve) => {
    if (done.signal.aborted) resolve();
    else done.signal.addEventListener('abort', () => resolve(), { once: true });
  })).catch(() => { /* the page is closing */ });
  return () => done.abort();
}

async function hasSiteView(address: string): Promise<boolean> {
  const held = await navigator.locks?.query().catch(() => undefined);
  return !!held?.held?.some(({ name }) => name === viewLock(address));
}

/**
 * A view that already shows the site moves on to its author's new version by
 * itself, so another is opened only when the member `asked`. A browser may
 * block the tab without saying so: always leave them a way to ask.
 */
export async function openLiveSite({ address, content }: SwarmSite, asked = false): Promise<void> {
  const phone = phoneSites();
  if (phone) {
    await phone.open({ title: content.title, html: guardSiteDocument(composeSiteDocument(content, await mediaUrls(content.media))) });
    return;
  }
  if (!asked && await hasSiteView(address)) return;
  // The new tab gets no line back to this one, so a page stuck in a loop can't freeze the editor.
  window.open(`/sites/${address}`, '_blank', 'noopener');
}
