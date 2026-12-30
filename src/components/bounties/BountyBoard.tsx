/**
 * BountyBoard — the list of open bounties, the same on its page, in the pub
 * and in The Raven's ship log. Each row goes to the post that announced it.
 */
import { useState } from "react";
import { Link } from "react-router-dom";
import { ChevronDown, ChevronRight } from "lucide-react";
import { amountText } from "@/components/profile/holdForms";
import { bountiesPath } from "@/lib/announcements/tags";
import { countBounties, type BountyStack } from "@/lib/tokenHolds/bountyBoard";
import { slotsLeft, type CampaignView } from "@/lib/tokenHolds/holdLedger";
import type { Bounty } from "@/lib/tokenHolds/records";
import { useBountyBoard, useBountyPosts } from "@/lib/tokenHolds/useBountyBoard";
import { useMemberName } from "@/lib/tokenHolds/useHolds";

type Posts = ReadonlyMap<string, string>;
const MORE = "flex min-h-11 w-full items-center justify-center gap-1 rounded-md px-3 text-sm underline-offset-4 hover:underline";

/** `first`: how many to show before "Show all". */
export function BountyBoard({ first }: { first?: number }) {
  const stacks = useBountyBoard();
  const posts = useBountyPosts(stacks);
  const [all, setAll] = useState(false);
  if (stacks.length === 0) return <p className="text-sm opacity-75">No open bounties right now. A creator can post one from the Market tab of their profile.</p>;
  const shown = all || !first ? stacks : stacks.slice(0, first);
  return (
    <div data-testid="bounty-board">
      <ul className="space-y-2">
        {shown.map((s) => <Stack key={s.front.campaign.id} stack={s} posts={posts} />)}
      </ul>
      {shown.length < stacks.length && <button type="button" className={MORE} onClick={() => setAll(true)}>Show all {countBounties(stacks)}</button>}
    </div>
  );
}

function Stack({ stack: { front, more }, posts }: { stack: BountyStack; posts: Posts }) {
  const [open, setOpen] = useState(false);
  const name = useMemberName(front.campaign.ownerId);
  return (
    <li className="space-y-2">
      <Row view={front} name={name} posts={posts} />
      {more.length > 0 && (
        <button type="button" aria-expanded={open} className={MORE} onClick={() => setOpen(!open)}>
          <span className="min-w-0 truncate">{open ? "Show fewer" : `${more.length} more`} from {name}</span>
          <ChevronDown className={`h-4 w-4 shrink-0 transition-transform ${open ? "rotate-180" : ""}`} aria-hidden />
        </button>
      )}
      {open && <ul className="space-y-2 pl-4">{more.map((v) => <li key={v.campaign.id}><Row view={v} name={name} posts={posts} /></li>)}</ul>}
    </li>
  );
}

function Row({ view, name, posts }: { view: CampaignView<Bounty>; name: string; posts: Posts }) {
  const b = view.campaign;
  const post = posts.get(b.id);
  return (
    <Link
      // Without its post here, the bounty itself is still on its creator's market page.
      to={post ? `/posts/${encodeURIComponent(post)}` : bountiesPath(b.ownerId)}
      className="flex min-h-14 items-center gap-3 rounded-md border border-foreground/15 px-3 py-2 hover:bg-foreground/5"
    >
      <span className="min-w-0 flex-1">
        <strong className="block break-words text-sm">{b.name}</strong>
        <span className="block break-words text-xs opacity-75">{name} · {slotsLeft(view)} of {b.slots} {b.slots === 1 ? "place" : "places"} left</span>
      </span>
      <span className="shrink-0 text-right">
        <span className="block font-mono text-sm">{amountText(b.reward, `$${b.ticker}`)}</span>
        <span className="block text-xs opacity-75">{post ? "View post" : "View bounty"}</span>
      </span>
      <ChevronRight className="h-4 w-4 shrink-0 opacity-60" aria-hidden />
    </Link>
  );
}
