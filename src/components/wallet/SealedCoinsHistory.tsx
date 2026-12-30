import { useEffect, useState } from "react";
import { History } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { getSealedCoinHistory, type SealedCoinRecord } from "@/lib/blockchain/sealedCoins";
import { coinWeight } from "@/lib/blockchain/coinWeight";
import { ENGRAVING_MANUAL_MIN_BYTES } from "@/lib/blockchain/engravingTiers";
import { quoteSealedCoin, sellSealedCoin } from "@/lib/blockchain/sealedCoinMarket";
import { Button } from "@/components/ui/button";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { toast } from "sonner";

export function SealedCoinsHistory({ userId }: { userId: string }) {
  const [rows, setRows] = useState<SealedCoinRecord[]>([]);
  const [selling, setSelling] = useState<{ row: SealedCoinRecord; price: number } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    const refresh = () => { void getSealedCoinHistory(userId).then((r) => { if (active) setRows(r); }).catch(() => {}); };
    refresh();
    window.addEventListener("coin-engraving-update", refresh);
    window.addEventListener("swarm-coin-minted", refresh);
    return () => { active = false; window.removeEventListener("coin-engraving-update", refresh); window.removeEventListener("swarm-coin-minted", refresh); };
  }, [userId]);
  const ask = async (row: SealedCoinRecord) => {
    setBusy(true);
    try { setSelling({ row, price: await quoteSealedCoin(row.bytes) }); }
    catch (err) { toast.error(err instanceof Error ? err.message : "The price can't be read right now."); }
    finally { setBusy(false); }
  };
  const sell = async () => {
    if (!selling) return;
    setBusy(true);
    try {
      await sellSealedCoin(userId, selling.row.coinId);
      toast.success("Put on sale. Others see it once it is in a block.");
    } catch (err) { toast.error(err instanceof Error ? err.message : "This coin couldn't be put on sale."); }
    finally { setSelling(null); setBusy(false); }
  };
  return (
    <section className="space-y-3 border-b pb-5" aria-label="Sealed coins">
      <div className="flex items-center gap-2">
        <History className="h-4 w-4 text-primary" />
        <h3 className="font-semibold">Sealed coins</h3>
        <Badge variant="outline">{rows.length}</Badge>
      </div>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">No sealed coins yet.</p>
      ) : (
        <ul className="max-h-72 space-y-2 overflow-y-auto">
          {rows.map((r) => (
            <li key={r.coinId} className="rounded-md border p-2 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate font-mono">{r.coinId}</span>
                <Badge variant="secondary" className="capitalize">{r.tier}</Badge>
              </div>
              <div className="mt-1 flex flex-wrap justify-between gap-2 text-muted-foreground tabular-nums">
                <span>Weight {coinWeight(r.bytes).toFixed(2)} MB · {r.entries} {r.entries === 1 ? "item" : "items"}</span>
                <span>{r.sealedAt ? new Date(r.sealedAt).toLocaleString() : "—"}</span>
              </div>
              {r.names.length > 0 && <p className="mt-1 line-clamp-2 break-words">{r.names.slice(0, 5).join(" · ")}{r.names.length > 5 ? ` and ${r.names.length - 5} more` : ""}</p>}
              <div className="mt-2 flex items-center justify-end">
                {!r.held ? <span className="text-muted-foreground">On sale in the Market</span>
                  : r.entries > 0 && r.bytes >= ENGRAVING_MANUAL_MIN_BYTES && <Button size="sm" variant="outline" disabled={busy} onClick={() => void ask(r)}>Sell</Button>}
              </div>
              {r.merkleRoot && <p className="mt-1 truncate font-mono text-muted-foreground">{r.merkleRoot}</p>}
            </li>
          ))}
        </ul>
      )}
      <AlertDialog open={!!selling} onOpenChange={(open) => { if (!open) setSelling(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Sell this sealed coin?</AlertDialogTitle>
            <AlertDialogDescription>
              It holds {selling ? coinWeight(selling.row.bytes).toFixed(2) : 0} MB, worth about {selling?.price.toFixed(4)} SWARM now. The price follows the weight on sale and the vault until someone buys it.
              The coin and the 1 SWARM in it stay locked in the Market until it sells or you take it back. You are paid when it reaches the buyer, so this device has to come online for that. The buyer gets a copy of what is engraved; anything you posted stays posted.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction onClick={() => void sell()}>Put on sale</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
