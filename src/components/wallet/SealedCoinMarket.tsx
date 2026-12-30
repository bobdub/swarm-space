import { useCallback, useEffect, useState } from "react";
import { Stamp } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { coinWeight } from "@/lib/blockchain/coinWeight";
import {
  buySealedCoin, cancelSealedCoinOrder, getSealedCoinView, refundSealedCoin, SEALED_COIN_EVENT, withdrawSealedCoin, type SealedCoinView,
} from "@/lib/blockchain/sealedCoinMarket";
import { SALE_ESCROW_PREFIX } from "@/lib/blockchain/sealedCoinLedger";

const swarm = (n: number) => `${n.toLocaleString(undefined, { maximumFractionDigits: 4 })} SWARM`;
const weight = (bytes: number) => `${coinWeight(bytes).toFixed(2)} MB`;

/** Sealed coins on sale by weight, with this member's own sales and orders. */
export function SealedCoinMarket({ userId }: { userId: string }) {
  const [view, setView] = useState<SealedCoinView | null>(null);
  const [busy, setBusy] = useState(false);
  const [refunding, setRefunding] = useState<string | null>(null);
  const refresh = useCallback(() => { void getSealedCoinView(userId).then(setView).catch(() => {}); }, [userId]);
  useEffect(() => {
    refresh();
    const events = [SEALED_COIN_EVENT, "blockchain-transaction", "swarm-block-mined", "reward-pool-update"];
    events.forEach((name) => window.addEventListener(name, refresh));
    return () => events.forEach((name) => window.removeEventListener(name, refresh));
  }, [refresh]);

  const run = async (action: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try { await action(); toast.success(done); }
    catch (err) { toast.error(err instanceof Error ? err.message : "That didn't work. Nothing was moved."); }
    finally { setBusy(false); refresh(); }
  };
  const waits = (id: string) => view?.leaving.has(`${SALE_ESCROW_PREFIX}${id}`) ?? false;
  const row = "flex flex-wrap items-center justify-between gap-2 rounded-md border p-3 text-sm";

  return (
    <section className="space-y-3 border-b pb-5" aria-label="Sealed coins for sale">
      <div className="flex items-center gap-2">
        <Stamp className="h-4 w-4 text-primary" />
        <h3 className="font-semibold">Sealed coins for sale</h3>
        <Badge variant="outline">{view?.offers.length ?? 0}</Badge>
      </div>
      <p className="text-xs text-muted-foreground">
        Priced by weight: the 1 SWARM in the coin plus the data sealed on it. Your SWARM stays locked until the coin reaches you.
      </p>
      {view && view.offers.length === 0 && <p className="text-sm text-muted-foreground">No sealed coins are for sale.</p>}
      {view?.offers.map((o) => (
        <div key={o.id} className={row}>
          <span className="tabular-nums">{weight(o.bytes)} <span className="text-xs text-muted-foreground">· {o.entries} engraved</span></span>
          <span className="flex items-center gap-2 tabular-nums">
            {swarm(o.price)}
            {view.buying.has(o.id) ? <span className="text-xs text-muted-foreground">Waiting for a block</span>
              : <Button size="sm" disabled={busy || !userId || view.orders.some((x) => x.order.saleId === o.id)}
                onClick={() => void run(() => buySealedCoin(userId, o.id, o.price), "Your SWARM is locked for this coin. It is sent once its seller is online.")}>Buy</Button>}
          </span>
        </div>
      ))}
      {!!view?.orders.length && <h4 className="text-sm font-medium">On their way to you</h4>}
      {view?.orders.map(({ order, sale, won }) => (
        <div key={order.id} className={row}>
          <span className="tabular-nums">{sale ? weight(sale.bytes) : "Sealed coin"} <span className="text-xs text-muted-foreground">· {swarm(order.price)} locked</span></span>
          {waits(order.id) ? <span className="text-xs text-muted-foreground">Waiting for a block</span>
            : won ? <span className="text-xs text-muted-foreground">Yours. Its data arrives when the seller is online.</span>
            : <Button size="sm" variant="outline" disabled={busy} onClick={() => void run(() => cancelSealedCoinOrder(userId, order.id), "Your SWARM comes back with the next block.")}>Take it back</Button>}
        </div>
      ))}
      {!!(view?.mine.length || view?.listing.length) && <h4 className="text-sm font-medium">Your coins on sale</h4>}
      {view?.listing.map(({ id, bytes }) => (
        <div key={id} className={row}>
          <span className="tabular-nums">{weight(bytes)}</span>
          <span className="text-xs text-muted-foreground">Waiting for a block</span>
        </div>
      ))}
      {view?.mine.map(({ sale, order, price }) => (
        <div key={sale.id} className={row}>
          <span className="tabular-nums">{weight(sale.bytes)} <span className="text-xs text-muted-foreground">· {swarm(order?.price ?? price)}</span></span>
          {waits(order?.id ?? sale.id) ? <span className="text-xs text-muted-foreground">Waiting for a block</span>
            : sale.state === "open"
              ? <Button size="sm" variant="outline" disabled={busy} onClick={() => void run(() => withdrawSealedCoin(userId, sale.id), "It comes back to your wallet with the next block.")}>Take off sale</Button>
              : <span className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  Sold. You are paid when it arrives.
                  {refunding === sale.id
                    ? <Button size="sm" variant="destructive" disabled={busy} onClick={() => { setRefunding(null); void run(() => refundSealedCoin(userId, sale.id), "The buyer's SWARM goes back with the next block."); }}>Yes, they keep the coin and the SWARM</Button>
                    : <Button size="sm" variant="ghost" disabled={busy} onClick={() => setRefunding(sale.id)}>Give the payment back</Button>}
                </span>}
        </div>
      ))}
    </section>
  );
}
