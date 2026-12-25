/**
 * CreatorBounties — the bounties on a creator's Market tab: the open ones for
 * everyone, and for the creator a form, the submissions, and what can be
 * reclaimed. The tokens and rules are in `lib/tokenHolds`.
 */
import { useCallback, useState } from "react";
import { ChevronDown, Gift } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  bountiesOf, canReclaim, isBountyOpen, pendingEntries, slotsLeft, type CampaignView, type LedgerView,
} from "@/lib/tokenHolds/holdLedger";
import { acceptSubmission, cancelBounty, createBounty, declineSubmission, reclaim, submitBounty } from "@/lib/tokenHolds/holdActions";
import {
  MAX_ACTIVE_BOUNTIES, MAX_BOUNTY_CLAIMANTS, MAX_NAME, MAX_TEXT, poolTotal, type Bounty, type Entry,
} from "@/lib/tokenHolds/records";
import { useHolds, useMemberName, useOnline } from "@/lib/tokenHolds/useHolds";
import { Field, OFFLINE_NOTE, PANEL, amountText, useHoldAction } from "./holdForms";

interface Token { tokenId: string; ticker: string }
interface Props {
  ownerId: string;
  token: Token;
  isCreator: boolean;
  viewerId: string | null;
  /** The creator's own balance, for the form. */
  held: number;
  marketClosed: boolean;
}

export function CreatorBounties({ ownerId, token, isCreator, viewerId, held, marketClosed }: Props) {
  const all = useHolds(useCallback((ledger: LedgerView) => bountiesOf(ledger, ownerId), [ownerId]));
  const active = all.filter(isBountyOpen).slice(0, MAX_ACTIVE_BOUNTIES);
  const owed = isCreator ? all.filter(canReclaim) : [];
  const waiting = isCreator ? active.reduce((n, v) => n + pendingEntries(v).length, 0) : 0;
  const online = useOnline();
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);

  return (
    <Collapsible open={open} onOpenChange={setOpen} className={PANEL} data-testid="creator-bounties">
      <CollapsibleTrigger asChild>
        <Button type="button" variant="outline" className="h-auto w-full justify-between gap-3 whitespace-normal py-3 text-left">
          <span className="flex items-center gap-2"><Gift className="h-4 w-4 shrink-0" /> Claim Bounties</span>
          <span className="flex items-center gap-2 text-xs opacity-80">
            {active.length} active{waiting > 0 ? ` · ${waiting} to review` : ""}
            <ChevronDown className={`h-4 w-4 transition-transform ${open ? "rotate-180" : ""}`} />
          </span>
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent className="space-y-4 pt-4">
        {!online && <p className="text-sm text-foreground/70">{OFFLINE_NOTE}</p>}
        {isCreator && !marketClosed && (creating
          ? <BountyForm token={token} held={held} online={online} onClose={() => setCreating(false)} />
          : (
            <Button type="button" size="sm" disabled={active.length >= MAX_ACTIVE_BOUNTIES} onClick={() => setCreating(true)}>
              {active.length >= MAX_ACTIVE_BOUNTIES ? `${MAX_ACTIVE_BOUNTIES} bounties active, the most at a time` : "Create a bounty"}
            </Button>
          ))}
        {active.length === 0 && <p className="text-sm text-foreground/60">No active bounties right now.</p>}
        <ul className="space-y-3">
          {active.map((v) => <BountyCard key={v.campaign.id} view={v} isCreator={isCreator} viewerId={viewerId} online={online} />)}
          {owed.map((v) => <ReclaimRow key={v.campaign.id} view={v} online={online} />)}
        </ul>
      </CollapsibleContent>
    </Collapsible>
  );
}

function BountyForm({ token, held, online, onClose }: { token: Token; held: number; online: boolean; onClose: () => void }) {
  const { busy, run } = useHoldAction();
  const [name, setName] = useState("");
  const [task, setTask] = useState("");
  const [done, setDone] = useState("");
  const [reward, setReward] = useState("");
  const [slots, setSlots] = useState("1");
  const people = Number(slots);
  const total = Number.isInteger(people) && people >= 1 && people <= MAX_BOUNTY_CLAIMANTS ? poolTotal(Number(reward), people) : null;
  const short = total !== null && total > held;
  const ready = !!name.trim() && !!task.trim() && !!done.trim() && total !== null && !short;
  const create = () => run(
    () => createBounty(token, { name, task, done, reward: Number(reward), slots: people }),
    "Bounty created", `${amountText(total ?? 0, token.ticker)} locked until it is paid out or cancelled.`,
  ).then((ok) => { if (ok) onClose(); });
  return (
    <div role="form" aria-label="Create a bounty" className="space-y-3 rounded-md border border-border p-4">
      <Field label="Name"><Input value={name} maxLength={MAX_NAME} onChange={(e) => setName(e.target.value)} /></Field>
      <Field label="Task"><Textarea value={task} maxLength={MAX_TEXT} rows={3} onChange={(e) => setTask(e.target.value)} /></Field>
      <Field label="What counts as completed"><Textarea value={done} maxLength={MAX_TEXT} rows={2} onChange={(e) => setDone(e.target.value)} /></Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={`Reward per person (${token.ticker})`}>
          <Input type="number" inputMode="decimal" min={0} value={reward} onChange={(e) => setReward(e.target.value)} />
        </Field>
        <Field label={`Number of people (up to ${MAX_BOUNTY_CLAIMANTS})`}>
          <Input type="number" inputMode="numeric" min={1} max={MAX_BOUNTY_CLAIMANTS} value={slots} onChange={(e) => setSlots(e.target.value)} />
        </Field>
      </div>
      <p className={`text-sm ${short ? "text-destructive" : "text-foreground/70"}`}>
        Locks {total === null ? "–" : amountText(total, token.ticker)} of the {amountText(held, token.ticker)} you hold.
      </p>
      <div className="flex gap-2">
        <Button type="button" disabled={busy || !online || !ready} onClick={() => void create()}>
          {short ? `Not enough ${token.ticker}` : "Lock tokens and create"}
        </Button>
        <Button type="button" variant="ghost" onClick={onClose}>Close</Button>
      </div>
    </div>
  );
}

function BountyCard({ view, isCreator, viewerId, online }: {
  view: CampaignView<Bounty>; isCreator: boolean; viewerId: string | null; online: boolean;
}) {
  const b = view.campaign;
  const { busy, run } = useHoldAction();
  const pending = pendingEntries(view);
  const cancel = () => {
    if (!window.confirm("Cancel this bounty? Submissions still waiting can no longer be accepted. You can then reclaim the tokens that are left.")) return;
    void run(() => cancelBounty(b), "Bounty cancelled", "Reclaim the tokens that are left from the same list.");
  };
  return (
    <li className="space-y-3 rounded-md border border-border p-4 text-sm" data-testid="bounty">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h4 className="min-w-0 break-words text-base font-semibold text-foreground">{b.name}</h4>
        <span className="font-mono text-primary">{amountText(b.reward, b.ticker)} each</span>
      </div>
      <p className="whitespace-pre-wrap break-words text-foreground/80">{b.task}</p>
      <p className="whitespace-pre-wrap break-words text-foreground/70"><span className="font-semibold text-foreground/90">Done when:</span> {b.done}</p>
      <p className="text-xs text-foreground/60">{slotsLeft(view)} of {b.slots} places left</p>
      {isCreator ? (
        <>
          {pending.length === 0 && <p className="text-foreground/60">No submissions to review.</p>}
          {pending.map((e) => (
            <Submission key={e.id} entry={e} busy={busy || !online}
              onAccept={() => void run(() => acceptSubmission(b, e), "Accepted", `${amountText(b.reward, b.ticker)} paid.`)}
              onDecline={() => void run(() => declineSubmission(b, e), "Declined")} />
          ))}
          <Button type="button" size="sm" variant="ghost" disabled={busy || !online} onClick={cancel}>Cancel bounty</Button>
        </>
      ) : <SubmitBox view={view} viewerId={viewerId} online={online} />}
    </li>
  );
}

function Submission({ entry, busy, onAccept, onDecline }: { entry: Entry; busy: boolean; onAccept: () => void; onDecline: () => void }) {
  const name = useMemberName(entry.ownerId);
  return (
    <div className="space-y-2 rounded-md bg-background/60 p-3" data-testid="bounty-submission">
      <p className="font-semibold text-foreground/90">{name}</p>
      <p className="whitespace-pre-wrap break-words text-foreground/80">{entry.note}</p>
      <div className="flex gap-2">
        <Button type="button" size="sm" disabled={busy} onClick={onAccept}>Accept</Button>
        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={onDecline}>Decline</Button>
      </div>
    </div>
  );
}

function SubmitBox({ view, viewerId, online }: { view: CampaignView<Bounty>; viewerId: string | null; online: boolean }) {
  const { busy, run } = useHoldAction();
  const [note, setNote] = useState("");
  const mine = view.entries.find((e) => e.ownerId === viewerId);
  if (!viewerId) return <p className="text-foreground/60">Sign in to submit.</p>;
  if (view.paid.has(viewerId)) return <p className="text-primary">Accepted. You were paid {amountText(view.campaign.reward, view.campaign.ticker)}.</p>;
  if (mine && !view.declined.has(mine.id)) return <p className="text-foreground/70">Submitted. Waiting for the creator to review it.</p>;
  return (
    <div role="form" aria-label={`Submit to ${view.campaign.name}`} className="space-y-2">
      {mine && <p className="text-foreground/70">Your last submission was declined. You can try again.</p>}
      <Textarea aria-label="Proof or note" placeholder="Your proof or note, for example a link" rows={2} maxLength={MAX_TEXT} value={note} onChange={(e) => setNote(e.target.value)} />
      <p className="text-xs text-foreground/60">Notes travel openly between peers, so leave out anything private.</p>
      <Button type="button" size="sm" disabled={busy || !online || !note.trim()}
        onClick={() => void run(() => submitBounty(view.campaign, note), "Submitted", "The creator will review it.")}>
        Submit
      </Button>
    </div>
  );
}

function ReclaimRow({ view, online }: { view: CampaignView<Bounty>; online: boolean }) {
  const { busy, run } = useHoldAction();
  const { name, ticker } = view.campaign;
  const left = amountText(view.left, ticker);
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border p-4 text-sm">
      <span className="min-w-0 break-words text-foreground/80">{name} was cancelled. {left} left.</span>
      <Button type="button" size="sm" disabled={busy || !online} onClick={() => void run(() => reclaim(view.campaign), "Reclaimed", `${left} back in your wallet.`)}>
        Reclaim
      </Button>
    </li>
  );
}
