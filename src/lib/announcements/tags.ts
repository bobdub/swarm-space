/**
 * Which token, sub-chain or bounty a post announces, carried in one tag.
 *
 * Tags are already inside every release's post signature, so nobody but the
 * author can add or change one, and an older release shows an ordinary post.
 */
import type { Post } from '@/types';

export type AnnouncementKind = 'token' | 'chain' | 'bounty';
export interface AnnouncementRef { kind: AnnouncementKind; id: string }

const PREFIX: Record<AnnouncementKind, string> = {
  token: 'market_deploy:v1:',
  chain: 'chain_deploy:v1:',
  bounty: 'bounty:v1:',
};
const KINDS = Object.keys(PREFIX) as AnnouncementKind[];

export const isAnnouncementId = (id: unknown): id is string => typeof id === 'string' && /^[\w-]{1,128}$/.test(id);

export const announcementTag = ({ kind, id }: AnnouncementRef): string => PREFIX[kind] + id;

/** What a post announces, or null when it is an ordinary post. */
export function readAnnouncement(post: Pick<Post, 'tags'>): AnnouncementRef | null {
  if (!Array.isArray(post.tags)) return null;
  for (const tag of post.tags) {
    if (typeof tag !== 'string') continue;
    const kind = KINDS.find((k) => tag.startsWith(PREFIX[k]));
    const id = kind && tag.slice(PREFIX[kind].length);
    if (kind && isAnnouncementId(id)) return { kind, id };
  }
  return null;
}

/** Where a token's or a bounty's own page is: the market tab of the member who made it. */
export const marketPath = (ownerId: string): string => `/u/${encodeURIComponent(ownerId)}?tab=market`;
export const bountiesPath = (ownerId: string): string => `${marketPath(ownerId)}&bounties=open`;
/** Sub-chains have no page of their own: this lists the ones shared with you. */
export const CHAINS_PATH = '/wallet?tab=coins';
