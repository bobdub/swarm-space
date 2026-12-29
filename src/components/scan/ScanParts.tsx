/** Pieces SwarmScan and the token pages share. */
import type { ReactNode } from "react";
import { Copy } from "lucide-react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { IS_SWARM, NETWORK } from "@/lib/blockchain/network";
import { creatorTokenOf, tokenPath, type ScanEntry } from "@/lib/blockchain/swarmScan";
import { SWARM_SCAN_PATH } from "@/lib/blockchain/wallets/swarmEvmNetwork";
import { describeLedgerEntry } from "@/lib/history/unifiedHistory";

export const shortId = (id: string): string => (id.length > 20 ? `${id.slice(0, 10)}…${id.slice(-6)}` : id);
export const formatCount = (n: number, digits = 6): string => n.toLocaleString(undefined, { maximumFractionDigits: digits });
/** Real time, as the wallet shows the same entries, with the zone named so two people can compare. */
export const formatTime = (iso: string): string => {
  const at = new Date(iso);
  return Number.isNaN(at.getTime()) ? "Unknown time" : at.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "long" });
};
export const blockPath = (height: number): string => `${SWARM_SCAN_PATH}/block/${height}`;
export const txPath = (id: string): string => `${SWARM_SCAN_PATH}/tx/${encodeURIComponent(id)}`;

export function CopyButton({ value, label }: { value: string; label: string }) {
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      toast.success(`${label} copied`);
    } catch {
      toast.error("Could not copy. Select the text and copy it instead.");
    }
  };
  return (
    <Button type="button" variant="ghost" size="icon" className="h-7 w-7 shrink-0" aria-label={`Copy ${label}`} onClick={() => void copy()}>
      <Copy className="h-3.5 w-3.5" />
    </Button>
  );
}

export function Field({ label, copy, children }: { label: string; copy?: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5 border-b border-border/60 py-2 last:border-0 sm:flex-row sm:items-center sm:gap-4">
      <dt className="shrink-0 text-xs text-muted-foreground sm:w-40 sm:text-sm">{label}</dt>
      <dd className="flex min-w-0 flex-1 items-center gap-1 text-sm">
        <span className="min-w-0 break-all">{children}</span>
        {copy !== undefined && <CopyButton value={copy} label={label} />}
      </dd>
    </div>
  );
}

/** Says plainly whose view this is. */
export function LocalLedgerNote() {
  return (
    <p role="note" className="rounded-md border border-primary/40 bg-primary/10 px-3 py-2 text-sm">
      This is the ledger as this device holds it, not a network-wide consensus. Another device may have newer blocks or
      ones that never reached yours.
      {!IS_SWARM && ` You're on ${NETWORK.name} (${NETWORK.ticker}), so the blocks and transactions here are that chain's.`}
    </p>
  );
}

/** `onTokenPage` leaves out the link to the token whose page this already is. */
export function EntryList({ entries, empty, onTokenPage = false }: { entries: readonly ScanEntry[]; empty: string; onTokenPage?: boolean }) {
  if (entries.length === 0) return <p className="py-4 text-sm text-muted-foreground">{empty}</p>;
  return (
    <ul className="divide-y divide-border/60">
      {entries.map(({ tx, block }) => {
        const { label, amounts } = describeLedgerEntry(tx);
        const tokenId = onTokenPage ? null : creatorTokenOf(tx);
        return (
          <li key={tx.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2 text-sm">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <Link to={txPath(tx.id)} className="font-medium text-primary hover:underline">{label}</Link>
                {!block && <Badge variant="secondary">Waiting for a block</Badge>}
                {tokenId && <Link to={tokenPath(tokenId)} className="text-xs text-primary hover:underline">View token</Link>}
              </div>
              <p className="break-all text-xs text-muted-foreground">{shortId(tx.from)} to {shortId(tx.to)}</p>
            </div>
            <div className="text-right">
              <p>{amounts.map((a) => `${formatCount(a.amount)} ${a.ticker}`).join(" for ")}</p>
              <p className="text-xs text-muted-foreground">
                {block && <><Link to={blockPath(block.index)} className="hover:underline">Block {block.index.toLocaleString()}</Link> · </>}
                {formatTime(tx.timestamp)}
              </p>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
