/**
 * CreatorAirdrop — the airdrop banner on a creator's Market tab. The pool is
 * locked when it is made; each claim is paid from it by the creator's device.
 */
import { useCallback, useEffect, useState } from "react";
import { PlaneTakeoff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  airdropEnded, airdropPlacesLeft, airdropsOf, canReclaim, isAirdropOpen, pendingEntries, type CampaignView, type LedgerView,
} from "@/lib/tokenHolds/holdLedger";
import { GAME_DAY_MS, claimAirdrop, createAirdrop, reclaim } from "@/lib/tokenHolds/holdActions";
import { MAX_AIRDROP_CLAIMANTS, MAX_AIRDROP_GAME_DAYS, poolTotal, type Airdrop } from "@/lib/tokenHolds/records";
import { useHolds, useOnline } from "@/lib/tokenHolds/useHolds";
import { networkNow } from "@/lib/time/networkClock";
import { Field, OFFLINE_NOTE, PANEL, TITLE, amountText, useHoldAction } from "./holdForms";

interface Token { tokenId: string; ticker: string }
interface Props {
  ownerId: string;
  token: Token;
  isCreator: boolean;
  viewerId: string | null;
  held: number;
  marketClosed: boolean;
}

/** "3.4 game-days (about 12 hours)". */
export function gameDaysText(ms: number): string {
  const days = Math.max(0, ms) / GAME_DAY_MS;
  const shown = days >= 10 ? Math.round(days) : Math.ceil(days * 10) / 10;
  const hours = Math.max(0, ms) / 3_600_000;
  const real = hours >= 48 ? `${Math.round(hours / 24)} days` : hours >= 1.5 ? `${Math.round(hours)} hours` : `${Math.max(1, Math.round(hours * 60))} minutes`;
  return `${shown} game-day${shown === 1 ? "" : "s"} (about ${real})`;
}

export function CreatorAirdrop({ ownerId, token, isCreator, viewerId, held, marketClosed }: Props) {
  const all = useHolds(useCallback((ledger: LedgerView) => airdropsOf(ledger, ownerId), [ownerId]));
  const online = useOnline();
  // The end is a moment on the clock: look again now and then.
  const [now, setNow] = useState(() => networkNow());
  useEffect(() => {
    const t = setInterval(() => setNow(networkNow()), 15_000);
    return () => clearInterval(t);
  }, []);
  const [creating, setCreating] = useState(false);
  const running = all.filter((v) => !airdropEnded(v, now) && (v.left > 0 || v.entries.some((e) => e.ownerId === viewerId)));
  const ended = all.filter((v) => airdropEnded(v, now) && (isCreator ? canReclaim(v)
    : pendingEntries(v).some((e) => e.ownerId === viewerId)));
  const canCreate = isCreator && !marketClosed && !all.some((v) => isAirdropOpen(v, now));
  if (running.length + ended.length === 0 && !canCreate) return null;
  return (
    <section className="space-y-3" aria-label="Airdrop">
      {[...running, ...ended].map((v) => <Banner key={v.campaign.id} view={v} now={now} isCreator={isCreator} viewerId={viewerId} online={online} />)}
      {canCreate && (creating
        ? <AirdropForm token={token} held={held} online={online} onClose={() => setCreating(false)} />
        : <Button type="button" variant="outline" onClick={() => setCreating(true)}><PlaneTakeoff className="mr-2 h-4 w-4" /> Create an airdrop</Button>)}
    </section>
  );
}

function Banner({ view, now, isCreator, viewerId, online }: {
  view: CampaignView<Airdrop>; now: number; isCreator: boolean; viewerId: string | null; online: boolean;
}) {
  const a = view.campaign;
  const { busy, run } = useHoldAction();
  const over = airdropEnded(view, now);
  const claimed = !!viewerId && view.entries.some((e) => e.ownerId === viewerId);
  const paid = !!viewerId && view.paid.has(viewerId);
  const left = amountText(view.left, a.ticker);
  return (
    <div className="flex flex-wrap items-center justify-between gap-4 rounded-md border border-primary/60 bg-primary/10 p-4 sm:p-6" data-testid="airdrop">
      <div className="min-w-0 space-y-1">
        <div className={`flex items-center gap-2 ${TITLE}`}><PlaneTakeoff className="h-4 w-4 text-primary" /> {a.ticker} Airdrop</div>
        <p className="text-sm text-foreground/80">
          <span className="font-mono text-primary">{amountText(a.reward, a.ticker)}</span> each for {a.slots} {a.slots === 1 ? "person" : "people"}
        </p>
        <p className="text-xs text-foreground/70">
          {over ? "Ended" : `${airdropPlacesLeft(view)} of ${a.slots} places left · ends in ${gameDaysText(a.endsAt - now)}`}
        </p>
        {!online && <p className="text-xs text-foreground/70">{OFFLINE_NOTE}</p>}
      </div>
      {isCreator ? (over
        ? <Button type="button" disabled={busy || !online} onClick={() => void run(() => reclaim(a), "Reclaimed", "The tokens left are back in your wallet.")}>Reclaim {left}</Button>
        : <p className="max-w-xs text-sm text-foreground/70">{view.paid.size} paid. Claims are paid from this device while it is open and connected.</p>)
        : paid ? <p className="text-sm text-primary">You received {amountText(a.reward, a.ticker)}.</p>
        : claimed ? <p className="max-w-xs text-sm text-foreground/70">Claimed. Your tokens arrive once the creator&apos;s device is online.</p>
        : !viewerId ? <p className="text-sm text-foreground/70">Sign in to claim.</p>
        : (
          <Button type="button" disabled={busy || !online || !isAirdropOpen(view, now)}
            onClick={() => void run(() => claimAirdrop(a), "Airdrop claimed", "Your tokens arrive once the creator's device is online.")}>
            {isAirdropOpen(view, now) ? "Claim Airdrop" : "All places taken"}
          </Button>
        )}
    </div>
  );
}

function AirdropForm({ token, held, online, onClose }: { token: Token; held: number; online: boolean; onClose: () => void }) {
  const { busy, run } = useHoldAction();
  const [slots, setSlots] = useState("10");
  const [reward, setReward] = useState("");
  const [days, setDays] = useState("7");
  const people = Number(slots);
  const gameDays = Number(days);
  const total = Number.isInteger(people) && people >= 1 && people <= MAX_AIRDROP_CLAIMANTS ? poolTotal(Number(reward), people) : null;
  const daysOk = Number.isInteger(gameDays) && gameDays >= 1 && gameDays <= MAX_AIRDROP_GAME_DAYS;
  const short = total !== null && total > held;
  const create = () => run(
    () => createAirdrop(token, { slots: people, reward: Number(reward), gameDays }),
    "Airdrop created", `${amountText(total ?? 0, token.ticker)} locked until it ends.`,
  ).then((ok) => { if (ok) onClose(); });
  return (
    <div role="form" aria-label="Create an airdrop" className={`${PANEL} space-y-3`}>
      <div className={TITLE}>New airdrop</div>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label={`Participants (up to ${MAX_AIRDROP_CLAIMANTS})`}>
          <Input type="number" inputMode="numeric" min={1} max={MAX_AIRDROP_CLAIMANTS} value={slots} onChange={(e) => setSlots(e.target.value)} />
        </Field>
        <Field label={`${token.ticker} per participant`}>
          <Input type="number" inputMode="decimal" min={0} value={reward} onChange={(e) => setReward(e.target.value)} />
        </Field>
        <Field label={`Game-days (up to ${MAX_AIRDROP_GAME_DAYS})`}>
          <Input type="number" inputMode="numeric" min={1} max={MAX_AIRDROP_GAME_DAYS} value={days} onChange={(e) => setDays(e.target.value)} />
        </Field>
      </div>
      <p className={`text-sm ${short ? "text-destructive" : "text-foreground/70"}`}>
        Locks {total === null ? "–" : amountText(total, token.ticker)} of the {amountText(held, token.ticker)} you hold
        {daysOk ? `, for ${gameDaysText(gameDays * GAME_DAY_MS)}` : ""}. It can&apos;t be stopped early.
      </p>
      <div className="flex gap-2">
        <Button type="button" disabled={busy || !online || !daysOk || total === null || short} onClick={() => void create()}>
          {short ? `Not enough ${token.ticker}` : "Lock tokens and start"}
        </Button>
        <Button type="button" variant="ghost" onClick={onClose}>Close</Button>
      </div>
    </div>
  );
}
