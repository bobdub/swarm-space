import { parseSiteTarget, siteAddress } from './siteRecord';

/** The full or short address, with its page if it names one, behind a `swarm://` link in a site, or null for any other link. */
export function linkedSite(href: string): string | null {
  const target = /^swarm:\/\//i.test(href) ? parseSiteTarget(href) : null;
  if (!target) return null;
  const site = target.authorId ? siteAddress({ name: target.name, authorId: target.authorId }) : target.name;
  return target.page ? `${site}/${target.page}` : site;
}
