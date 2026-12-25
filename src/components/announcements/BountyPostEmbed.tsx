import { useCallback, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Target } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { BountySubmitForm } from "@/components/profile/BountySubmitForm";
import { amountText } from "@/components/profile/holdForms";
import { bountiesPath } from "@/lib/announcements/tags";
import { campaignView, isBountyOpen, pendingEntries, slotsLeft, standingOf, type CampaignView, type LedgerView } from "@/lib/tokenHolds/holdLedger";
import { getCampaign } from "@/lib/tokenHolds/holdStore";
import type { Bounty } from "@/lib/tokenHolds/records";
import { useHolds, useOnline } from "@/lib/tokenHolds/useHolds";
import { EMBED } from "./embedStyle";

function statusOf(v: CampaignView<Bounty>): string {
  if (!v.funded) return "Waiting for its tokens to be locked";
  if (v.cancelledAt !== null || v.reclaimed) return "Cancelled";
  return slotsLeft(v) > 0 ? "Open" : "Bounty Full";
}

/** A live bounty inside the post that announced it: what it asks, what is left, and a place to submit. */
export function BountyPostEmbed({ bountyId, authorId, viewerId }: { bountyId: string; authorId: string; viewerId: string | null }) {
  const view = useHolds(useCallback((ledger: LedgerView) => {
    const c = getCampaign(bountyId);
    // Only its own creator's post may stand for a bounty.
    return c?.type === "bounty" && c.ownerId === authorId ? campaignView(ledger, c) : null;
  }, [bountyId, authorId]));
  const online = useOnline();
  if (!view) {
    return (
      <section aria-label="Bounty" className={EMBED}>
        <p className="text-sm text-foreground/70">This bounty isn't on this device. It may still be on its way from a peer, or it ended a while ago.</p>
      </section>
    );
  }
  const b = view.campaign;
  const open = isBountyOpen(view);
  return (
    <section aria-label="Bounty" className={EMBED} data-testid="bounty-embed">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h4 className="flex min-w-0 items-center gap-2 text-base font-semibold text-foreground">
          <Target className="h-4 w-4 shrink-0 text-secondary" /><span className="min-w-0 break-words">{b.name}</span>
        </h4>
        <Badge variant={open ? "default" : "secondary"}>{statusOf(view)}</Badge>
      </div>
      <p className="font-mono text-sm text-primary">
        {amountText(b.reward, `$${b.ticker}`)} each · {slotsLeft(view)} of {b.slots} places left
      </p>
      <p className="whitespace-pre-wrap break-words text-sm text-foreground/80">{b.task}</p>
      <p className="whitespace-pre-wrap break-words text-sm text-foreground/70"><span className="font-semibold text-foreground/90">Done when:</span> {b.done}</p>
      <div className="text-sm">{viewerId === b.ownerId ? <ForCreator view={view} /> : <ForViewer view={view} viewerId={viewerId} open={open} online={online} />}</div>
    </section>
  );
}

function ForCreator({ view }: { view: CampaignView<Bounty> }) {
  const waiting = isBountyOpen(view) ? pendingEntries(view).length : 0;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="text-foreground/75">{waiting === 0 ? "No submissions to review." : `${waiting} ${waiting === 1 ? "submission" : "submissions"} to review`}</p>
      <Button asChild size="sm" variant={waiting > 0 ? "default" : "outline"}><Link to={bountiesPath(view.campaign.ownerId)}>Review submissions</Link></Button>
    </div>
  );
}

function ForViewer({ view, viewerId, open, online }: { view: CampaignView<Bounty>; viewerId: string | null; open: boolean; online: boolean }): ReactNode {
  const standing = viewerId ? standingOf(view, viewerId) : null;
  if (standing === "paid") return <Badge>Reward Paid</Badge>;
  if (!open) return null;
  if (!standing) return <p className="text-foreground/60">Sign in with an account to submit.</p>;
  if (standing === "waiting") return <Badge variant="secondary">Submitted — awaiting creator review</Badge>;
  return (
    <>
      {!online && <p className="mb-2 text-foreground/70">Connect to a peer to submit.</p>}
      <BountySubmitForm bounty={view.campaign} online={online} again={standing === "declined"} label="Submit / Claim Bounty" />
    </>
  );
}
