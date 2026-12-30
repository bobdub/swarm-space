import { useEffect, useMemo, useState } from 'react';
import { getCurrentUser } from '@/lib/auth';
import { getBlockedUserIds } from '@/lib/connections';
import { getAll } from '@/lib/store';
import type { Post } from '@/types';
import { bountyPosts, stackBounties, type BountyStack } from './bountyBoard';
import { activeBounties, type LedgerView } from './holdLedger';
import { useHolds } from './useHolds';

const everybodys = (ledger: LedgerView) => activeBounties(ledger);

/** Every open bounty here, stacked, without those of members this person blocked. */
export function useBountyBoard(): BountyStack[] {
  const open = useHolds(everybodys);
  const [blocked, setBlocked] = useState<ReadonlySet<string> | null>(null);
  // Read again with the bounties, so a new block shows within half a minute.
  useEffect(() => {
    let live = true;
    const me = getCurrentUser()?.id;
    void (me ? getBlockedUserIds(me) : Promise.resolve([]))
      .catch(() => [] as string[])
      .then((ids) => { if (live) setBlocked((was) => (was && was.size === ids.length && ids.every((id) => was.has(id)) ? was : new Set(ids))); });
    return () => { live = false; };
  }, [open]);
  return useMemo(() => (blocked ? stackBounties(open, blocked) : []), [open, blocked]);
}

const SETTLE_MS = 500;

/** The announcing post of each bounty listed, as far as this device has it. */
export function useBountyPosts(stacks: readonly BountyStack[]): ReadonlyMap<string, string> {
  const [found, setFound] = useState<ReadonlyMap<string, string>>(new Map());
  const listed = stacks.flatMap((s) => [s.front, ...s.more]).map((v) => v.campaign);
  const key = listed.map((b) => b.id).sort().join();
  useEffect(() => {
    if (!key) return;
    let live = true;
    let timer = 0;
    const read = () => void getAll<Post>('posts')
      .then((posts) => { if (live) setFound(bountyPosts(posts, listed)); })
      .catch((err) => console.warn('[bounties] could not read the posts', err));
    const soon = () => { window.clearTimeout(timer); timer = window.setTimeout(read, SETTLE_MS); };
    read();
    window.addEventListener('p2p-posts-updated', soon);
    return () => { live = false; window.clearTimeout(timer); window.removeEventListener('p2p-posts-updated', soon); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` names what is listed
  }, [key]);
  return found;
}
