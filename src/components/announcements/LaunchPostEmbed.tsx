import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ShieldCheck, Timer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { launchEntries, provenLaunch, type Launch, type LaunchKind } from "@/lib/announcements/launchLedger";
import { CHAINS_PATH, marketPath } from "@/lib/announcements/tags";
import type { LedgerView } from "@/lib/tokenHolds/holdLedger";
import { useHolds } from "@/lib/tokenHolds/useHolds";
import { EMBED } from "./embedStyle";

/** Under a launch post: what the ledger says about it, and the way to the market or the chain. */
export function LaunchPostEmbed({ kind, id, authorId }: { kind: LaunchKind; id: string; authorId: string }) {
  const entries = useHolds(useCallback((ledger: LedgerView) => launchEntries(ledger, kind, authorId, id), [kind, authorId, id]));
  const [launch, setLaunch] = useState<Launch | null>(null);
  useEffect(() => {
    let live = true;
    void provenLaunch(entries, authorId).then((found) => { if (live) setLaunch(found); });
    return () => { live = false; };
  }, [entries, authorId]);
  const confirmed = !!launch?.mined;
  const Icon = confirmed ? ShieldCheck : Timer;
  return (
    <section aria-label={kind === "token" ? "Creator token" : "Sub-chain"} className={`${EMBED} flex flex-wrap items-center justify-between gap-3`}>
      <p className="flex min-w-0 items-center gap-2 text-sm text-foreground/75">
        <Icon className={`h-4 w-4 shrink-0 ${confirmed ? "text-secondary" : "text-foreground/50"}`} />
        {confirmed ? `$${launch.ticker} is confirmed on the ledger` : "Not in a block on this device yet"}
      </p>
      <Button asChild size="sm">
        <Link to={kind === "token" ? marketPath(authorId) : CHAINS_PATH}>{kind === "token" ? "Visit Market" : "Explore chain"}</Link>
      </Button>
    </section>
  );
}
