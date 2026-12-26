import { OFFICIAL_HOSTS } from '@/lib/blockchain/networkIdentity';

/** Where anyone can open SWARM, with or without the app. */
export const PUBLIC_ORIGIN = 'https://swarm-space.lovable.app';

/**
 * The address for links that other people will open. The apps' own address leads
 * nowhere for anyone else, so SWARM's links always name the public one. Another
 * deployment is its own network, so its links stay on its own address.
 */
export function publicOrigin(
  { hostname, origin }: { hostname: string; origin: string } = window.location,
): string {
  return OFFICIAL_HOSTS.includes(hostname) ? PUBLIC_ORIGIN : origin;
}
