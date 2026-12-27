import { PUBLIC_ORIGIN } from './publicOrigin';

/**
 * `swarm://home/connect#peer-…` names a page of SWARM and opens in Swarm Browser
 * (desktop/src/address.cjs, Address.java). `https://…/connect#peer-…` names the
 * same page and opens in any browser.
 */
const APP_PAGE = /^swarm:\/\/home(?=[/?#]|$)/i;

export const isAppLink = (text: string): boolean => APP_PAGE.test(text.trim());

/** The https form of a swarm:// link to a page of SWARM. Any other text comes back as it is. */
export const webLinkOf = (text: string): string => text.trim().replace(APP_PAGE, PUBLIC_ORIGIN);

/** The swarm:// form of one of our web links. */
export function appLinkOf(webLink: string): string {
  const { pathname, search, hash } = new URL(webLink);
  return `swarm://home${pathname}${search}${hash}`;
}

/**
 * Whether this page runs in Swarm Browser, on a computer or a phone. A website can't
 * tell if the app is installed. The port is for an app whose account has not moved to
 * the app's own address yet (nearbyEndpoint in signalingEndpoints.ts).
 */
export function inSwarmBrowser(hostname = window.location.hostname): boolean {
  return hostname === 'swarm.localhost' || typeof (globalThis as { swarmNearbyPort?: unknown }).swarmNearbyPort === 'number';
}
