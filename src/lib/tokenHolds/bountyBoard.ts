/**
 * bountyBoard — every open bounty this device knows, as the boards list them:
 * newest first, with a busy poster's folded into one stack. Only a way to find
 * them: submitting, paying and cancelling stay where they are.
 */
import type { Post } from '@/types';
import { readAnnouncement } from '@/lib/announcements/tags';
import type { CampaignView } from './holdLedger';
import type { Bounty } from './records';

type View = CampaignView<Bounty>;

/** A poster with more open bounties than this gets one stack instead of a row for each. */
export const STACK_OVER = 3;

export interface BountyStack {
  front: View;
  /** The same poster's others, newest first. */
  more: View[];
}

const newest = (a: View, b: View) => b.campaign.createdAt - a.campaign.createdAt || (a.campaign.id < b.campaign.id ? -1 : 1);

export function stackBounties(open: readonly View[], blocked: ReadonlySet<string> = new Set()): BountyStack[] {
  const byOwner = new Map<string, View[]>();
  for (const v of open) {
    const { ownerId } = v.campaign;
    if (!blocked.has(ownerId)) byOwner.set(ownerId, [...(byOwner.get(ownerId) ?? []), v]);
  }
  return [...byOwner.values()].flatMap((theirs) => {
    const [front, ...more] = theirs.sort(newest);
    return theirs.length > STACK_OVER ? [{ front, more }] : theirs.map((v) => ({ front: v, more: [] }));
  }).sort((a, b) => newest(a.front, b.front));
}

/** What fits on a painted board of `rows`: every stack's newest first, then the rest of the stacks while there is room. */
export function boardRows(stacks: readonly BountyStack[], rows: number): Array<{ view: View; more: number }> {
  let spare = Math.max(0, rows - stacks.length);
  return stacks.slice(0, rows).flatMap(({ front, more }) => {
    const shown = [front, ...more.slice(0, spare)];
    spare -= shown.length - 1;
    const hidden = more.length + 1 - shown.length;
    return shown.map((view, i) => ({ view, more: i === shown.length - 1 ? hidden : 0 }));
  });
}

export const countBounties = (stacks: readonly BountyStack[]): number => stacks.reduce((n, s) => n + 1 + s.more.length, 0);

/** The post that announced each bounty, by bounty id. Only its own creator's post counts. */
export function bountyPosts(posts: readonly Pick<Post, 'id' | 'author' | 'tags'>[], bounties: readonly Bounty[]): Map<string, string> {
  const owners = new Map(bounties.map((b) => [b.id, b.ownerId]));
  const found = new Map<string, string>();
  for (const post of posts) {
    const ref = readAnnouncement(post);
    if (ref?.kind === 'bounty' && owners.has(ref.id) && owners.get(ref.id) === post.author) found.set(ref.id, post.id);
  }
  return found;
}
