/** Whether new assets join the wallet by themselves, and the received tokens that did not. */
import { useCallback, useEffect, useState } from "react";
import { Plus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { getSwarmChain } from "@/lib/blockchain/chain";
import { CUSTOM_TOKENS_EVENT } from "@/lib/blockchain/deposits/customTokens";
import { addReceivedToken, DISCOVERY_SETTING_EVENT, isAutoAddOn, listUnaddedTokens, setAutoAdd, type ReceivedToken } from "@/lib/blockchain/wallets/assetDiscovery";

const EVENTS = [CUSTOM_TOKENS_EVENT, DISCOVERY_SETTING_EVENT, "blockchain-transaction"];

export function AssetDiscoverySettings({ userId }: { userId: string }) {
  const read = useCallback(() => ({ on: isAutoAddOn(userId), waiting: listUnaddedTokens(userId) }), [userId]);
  const [{ on, waiting }, setState] = useState(read);
  const [adding, setAdding] = useState("");
  useEffect(() => {
    let live = true;
    const refresh = () => { if (live) setState(read()); };
    void getSwarmChain().whenReady().then(refresh);
    for (const e of EVENTS) window.addEventListener(e, refresh);
    return () => { live = false; for (const e of EVENTS) window.removeEventListener(e, refresh); };
  }, [read]);
  const add = async (token: ReceivedToken) => {
    setAdding(token.ref);
    try {
      const symbol = await addReceivedToken(userId, token);
      if (symbol) toast.success(`${symbol} added to your wallet`);
    } catch (err) { toast.error((err as Error).message); }
    finally { setAdding(""); }
  };
  return (
    <div className="space-y-2 rounded-md border p-3">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <Label htmlFor="asset-auto-add" className="text-sm font-medium">Add new assets automatically</Label>
          <p className="text-xs text-muted-foreground">
            A token you receive for the first time joins your wallet by itself. Delete one to reject it: it won't be added again.
          </p>
        </div>
        <Switch id="asset-auto-add" checked={on} onCheckedChange={(next) => setAutoAdd(userId, next)} />
      </div>
      {waiting.length > 0 && (
        <div className="space-y-1 border-t pt-2">
          <p className="text-xs font-medium text-muted-foreground">Received, not in your wallet</p>
          <ul className="space-y-1">
            {waiting.map((t) => (
              <li key={t.ref} className="flex items-center justify-between gap-2 text-sm">
                <span className="truncate text-muted-foreground">{t.amount.toLocaleString(undefined, { maximumFractionDigits: 8 })} {t.symbol}</span>
                <Button type="button" size="sm" variant="ghost" aria-label={`Add ${t.symbol}`} disabled={adding !== ""} onClick={() => void add(t)}>
                  <Plus className="mr-1 h-3 w-3" />{adding === t.ref ? "Adding…" : "Add"}
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
