/**
 * openLiveSite — shows a member the real page they just published, without
 * leaving the tab they published from: nothing opens by itself on the web or
 * in Swarm Browser, and Android shows its sandboxed screen over the editor.
 */
import { phoneSites } from './phoneSites';
import { composeSiteDocument } from './siteDocument';
import { guardSiteDocument } from './siteSandbox';
import { mediaUrls } from './siteMedia';
import type { SwarmSite } from './siteStore';

/**
 * True once the phone's sandboxed screen shows the page. False where there is
 * no such screen: the page is then opened in this same tab, when the member asks.
 */
export async function openLiveSite({ content }: SwarmSite): Promise<boolean> {
  const phone = phoneSites();
  if (!phone) return false;
  await phone.open({ title: content.title, html: guardSiteDocument(composeSiteDocument(content, await mediaUrls(content.media))) });
  return true;
}
