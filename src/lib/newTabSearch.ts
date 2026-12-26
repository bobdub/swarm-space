/**
 * newTabSearch — finds projects, creator tokens and posts for the new tab
 * (`/new-tab`). Members' sites have a search of their own (`siteSearch`).
 *
 * Only this device's own copies are read and nothing typed leaves it. It shows
 * no more than the ordinary pages would: projects the person may browse, and
 * posts their home feed would show.
 */
import type { UserMeta } from '@/lib/auth';
import { marketPath } from '@/lib/announcements/tags';
import { getAllProfileTokens } from '@/lib/blockchain/storage';
import { canViewWalledPost } from '@/lib/blockchain/walledPost';
import { dedupeMediaCoinPosts } from '@/lib/content/mediaCoinFeed';
import { fetchHomeFeed } from '@/lib/feed';
import { getBrowsableProjects } from '@/lib/projects';
import { textMatch } from '@/lib/sites/siteSearch';
import type { Post } from '@/types';

export const MAX_PER_GROUP = 5;
const TEXT_MAX = 160;

export interface Found { id: string; path: string; title: string; text: string }
export interface FoundGroup { heading: 'Projects' | 'Creator tokens' | 'Posts'; items: Found[] }

type Candidate = Found & { match: number };

const short = (text: string | undefined) => (text ?? '').replace(/\s+/g, ' ').trim().slice(0, TEXT_MAX);

/** Best match first; equal ones stay in the order they came. */
const bestOf = (found: Candidate[]): Found[] =>
  found.filter(({ match }) => match > 0).sort((a, b) => b.match - a.match).slice(0, MAX_PER_GROUP).map(({ match: _match, ...item }) => item);

async function findProjects(query: string, userId: string): Promise<Found[]> {
  const projects = await getBrowsableProjects(userId);
  return bestOf(projects.map(({ id, name, description, profile, tags }) => ({
    id,
    path: `/projects/${encodeURIComponent(id)}`,
    title: name,
    text: short(profile?.bio || description),
    match: textMatch(query, [
      { text: name, weight: 1 },
      { text: `${description ?? ''} ${profile?.bio ?? ''} ${(tags ?? []).join(' ')}`, weight: 0.7 },
    ]),
  })));
}

async function findTokens(query: string): Promise<Found[]> {
  const tokens = await getAllProfileTokens();
  return bestOf(tokens.map(({ tokenId, userId, name, ticker, description, closedAt }) => ({
    id: tokenId,
    path: marketPath(userId),
    title: `${name} ($${ticker})`,
    text: closedAt ? 'This market is closed.' : short(description),
    match: textMatch(query, [{ text: `${name} ${ticker}`, weight: 1 }, { text: description, weight: 0.7 }]),
  })));
}

/** What a post may say in a list: a wall or a sensitive mark hides its words here as it does on the post. */
function openText(post: Post, userId: string): { text: string; hidden?: string } {
  if (!canViewWalledPost(post, userId)) return { text: '', hidden: 'Walled post' };
  if (post.nsfw && post.author !== userId) return { text: '', hidden: 'Sensitive post' };
  return { text: post.content ?? '' };
}

async function findPosts(query: string, userId: string): Promise<Found[]> {
  const posts = dedupeMediaCoinPosts(await fetchHomeFeed('all'));
  return bestOf(posts.map((post) => {
    const { text, hidden } = openText(post, userId);
    // A tag with a colon is the app's own mark, such as an event's time.
    const tags = hidden ? [] : (post.tags ?? []).filter((tag) => !tag.includes(':'));
    return {
      id: post.id,
      path: `/posts/${encodeURIComponent(post.id)}`,
      title: `Post by ${post.authorName || post.author}`,
      text: hidden ?? short(text),
      match: textMatch(query, [{ text, weight: 1 }, { text: tags.join(' '), weight: 0.8 }, { text: post.authorName, weight: 0.5 }]),
    };
  }));
}

/** The groups that have a match. One that can't be read is left out, so the others still show. */
export async function searchDevice(query: string, user: Pick<UserMeta, 'id'>): Promise<FoundGroup[]> {
  const read = (heading: FoundGroup['heading'], items: Promise<Found[]>): Promise<FoundGroup> => items.then(
    (found) => ({ heading, items: found }),
    (error) => { console.warn(`[new tab] ${heading} could not be searched`, error); return { heading, items: [] }; },
  );
  const groups = await Promise.all([
    read('Projects', findProjects(query, user.id)),
    read('Creator tokens', findTokens(query)),
    read('Posts', findPosts(query, user.id)),
  ]);
  return groups.filter(({ items }) => items.length > 0);
}
