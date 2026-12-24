import { useCallback, useEffect, useMemo, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Landmark, Lock } from "lucide-react";
import { toast } from "sonner";
import { getCurrentUser } from "@/lib/auth";
import { useMarketGate } from "@/hooks/useMarketGate";
import { useCreditBalance } from "@/hooks/useCreditBalance";
import { marketVaultLayers, quoteVaultBuy, spotCreditsPerSwarm, type MarketVaultState } from "@/lib/blockchain/marketVaultPricing";
import { buySwarmFromVault, getMarketVaultState, getUnminedVaultTradeCount, getVaultCreditReserve, getVaultTokenHeld, sellSwarmForCredits, swapSwarmForToken, swapTokenForSwarm, swapCreatorTokenForSwarm } from "@/lib/blockchain/marketVault";
import { getCommunityMintMeLiquidity } from "@/lib/blockchain/mintmeMiner/communityLiquidity";
import { loadMarketPrices } from "@/lib/blockchain/infinity/donationPrices";
import { useCreatorMarketRate } from "@/hooks/useCreatorMarketRate";
import { quoteSwarmForCredits, quoteSwarmForToken, quoteTokenForSwarm, quoteCreatorTokenForSwarm } from "@/lib/blockchain/marketVaultPricing";
import { customTokenRef, listCustomTokens, type CustomToken } from "@/lib/blockchain/deposits/customTokens";
import { useNativeAssets } from "@/hooks/useNativeAssets";
import { nativeMarketPayments } from "@/lib/blockchain/wallets/nativeAssets";
import { getSwarmBalance } from "@/lib/blockchain/token";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

const fmt = (n: number, d = 4) => n.toLocaleString(undefined, { maximumFractionDigits: d });

export function MarketVaultPanel() {
  const user = getCurrentUser();
  const { canTrade, reason } = useMarketGate();
  const { balance: credits, refresh: refreshCredits } = useCreditBalance(user?.id ?? null);
  const [state, setState] = useState<MarketVaultState | null>(null);
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);
  const [payWith, setPayWith] = useState("");
  const [sellFor, setSellFor] = useState("");
  const [sellAmount, setSellAmount] = useState("");
  const [held, setHeld] = useState<Record<string, number>>({});
  const [swarm, setSwarm] = useState(0);
  const [creditReserve, setCreditReserve] = useState(0);
  const [unmined, setUnmined] = useState(0);
  const [mintMe, setMintMe] = useState<{ held: number; swarm: number } | null>(null);
  const nativeAssets = useNativeAssets(user?.id ?? "");
  const payments = useMemo(() => nativeMarketPayments(nativeAssets), [nativeAssets]);
  const paymentId = payments.some((asset) => asset.id === payWith) ? payWith : payments[0]?.id ?? "";
  const payment = payments.find((asset) => asset.id === paymentId);
  const unsupportedPayment = payment && payment.kind !== "credits" && payment.kind !== "custom" && payment.kind !== "creator";
  const creatorId = payment?.kind === "creator" ? payment.id.slice("creator:".length) : "";
  const liveRate = useCreatorMarketRate(creatorId);
  const creatorQuote = state && creatorId ? quoteCreatorTokenForSwarm(state, liveRate, Number(amount), payment?.available ?? 0) : null;
  const tokens: CustomToken[] = useMemo(() => (user?.id ? listCustomTokens(user.id) : []), [user?.id, state]);

  const load = useCallback(() => {
    void getMarketVaultState().then(setState).catch(() => {});
    void getVaultCreditReserve().then(setCreditReserve).catch(() => {});
    void getUnminedVaultTradeCount().then(setUnmined).catch(() => {});
    if (user?.id) void getSwarmBalance(user.id).then(setSwarm).catch(() => {});
    if (user?.id) void Promise.all(listCustomTokens(user.id).map(async (t) => [customTokenRef(t), await getVaultTokenHeld(customTokenRef(t))] as const))
      .then((rows) => setHeld(Object.fromEntries(rows))).catch(() => {});
  }, [user?.id]);
  useEffect(() => {
    load();
    const events = ["reward-pool-update", "blockchain-transaction", "creator-vault-update", "credit-transaction", "swarm-block-mined"];
    for (const name of events) window.addEventListener(name, load);
    return () => { for (const name of events) window.removeEventListener(name, load); };
  }, [load]);

  // Read from the MintMe network, so once per visit rather than on every ledger event.
  useEffect(() => {
    let active = true;
    void Promise.all([getCommunityMintMeLiquidity(), loadMarketPrices(["MINTME"])])
      .then(([held, prices]) => { if (active) setMintMe({ held, swarm: held * (prices.MINTME ?? 0) }); }).catch(() => {});
    return () => { active = false; };
  }, []);

  const layers = state ? marketVaultLayers(state) : null;
  const quote = useMemo(() => (state ? quoteVaultBuy(state, Number(amount), credits) : null), [state, amount, credits]);
  const payToken = payment?.kind === "custom" ? payment : undefined;
  const tokenQuote = state && payToken && user?.id
    ? quoteTokenForSwarm(state, held[payToken.contract ?? ""] ?? 0, Number(amount), payToken.available) : null;
  const sellToken = tokens.find((t) => customTokenRef(t) === sellFor);
  const sellCredits = sellFor === "credits";
  const sellQuote = sellCredits ? quoteSwarmForCredits(creditReserve, Number(sellAmount), swarm)
    : state && sellToken ? quoteSwarmForToken(state, held[customTokenRef(sellToken)] ?? 0, Number(sellAmount), swarm) : null;
  const sellSymbol = sellCredits ? "Labor" : sellToken?.symbol ?? "";

  const run = async (fn: () => Promise<string>) => {
    setBusy(true);
    try { toast.success(await fn()); setAmount(""); setSellAmount(""); refreshCredits(); load(); }
    catch (err) { toast.error(err instanceof Error ? err.message : "Trade failed"); }
    finally { setBusy(false); }
  };

  const buy = async () => {
    if (!user?.id || payment?.kind !== "credits" || !canTrade || !quote || quote.error) return;
    setBusy(true);
    try {
      const done = await buySwarmFromVault(user.id, quote.swarm);
      toast.success(`Bought ${fmt(done.swarm)} SWARM for ${done.credits} Labor`);
      setAmount("");
      refreshCredits();
      load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Purchase failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Landmark className="h-5 w-5 text-primary" /> Market Vault
        </CardTitle>
        <CardDescription>
          Trade with the community pool instead of waiting for another person. 40% of the pool is a protected floor that is never traded.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
          <Stat label="Vault (pool)" value={layers ? `${fmt(layers.pool, 2)} SWARM` : "—"} />
          <Stat label="Protected floor" value={layers ? `${fmt(layers.floor, 2)} SWARM` : "—"} icon />
          <Stat label="Liquid to trade" value={layers ? `${fmt(layers.liquid, 2)} SWARM` : "—"} />
          <Stat label="Spot price" value={state ? `${fmt(spotCreditsPerSwarm(state), 1)} Labor` : "—"} />
        </div>
        {layers && mintMe && mintMe.held > 0 ? (
          <div className="rounded-md border p-2 text-xs space-y-0.5">
            <Row k="Community MINTME from mining" v={`${fmt(mintMe.held)} MINTME${mintMe.swarm > 0 ? ` ≈ ${fmt(mintMe.swarm)} SWARM` : ""}`} />
            <Row k="Total liquidity" v={`≈ ${fmt(layers.liquid + mintMe.swarm, 2)} SWARM`} />
            <p className="text-[10px] text-muted-foreground">The MINTME is backing: trades are still paid from the liquid SWARM above, and it does not change prices.</p>
          </div>
        ) : null}
        <p className="text-[10px] text-muted-foreground">
          Figures come from mined blocks, so every member sees the same vault.
          {unmined > 0 && ` ${unmined === 1 ? "1 vault entry" : `${unmined} vault entries`} from this device will count once mined.`}
        </p>

        <Tabs defaultValue="buy">
          <TabsList className="grid grid-cols-2">
            <TabsTrigger value="buy">Buy SWARM</TabsTrigger>
            <TabsTrigger value="sell">Sell SWARM</TabsTrigger>
          </TabsList>
          <TabsContent value="buy" className="space-y-3">
            <div>
              <Label>Pay with</Label>
              <Select value={paymentId} onValueChange={(value) => { setPayWith(value); setAmount(""); }}>
                <SelectTrigger aria-label="Pay with" disabled={payments.length === 0}><SelectValue placeholder="No positive Native balances" /></SelectTrigger>
                <SelectContent>
                  {payments.map((asset) => (
                    <SelectItem key={asset.id} value={asset.id}>
                      {asset.label} ({fmt(asset.amount, 6)})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label htmlFor="vault-buy">{payment && payment.kind !== "credits" ? `${payment.symbol} to pay` : "SWARM to buy"}</Label>
              <Input id="vault-buy" type="number" min="0" step="0.0001" placeholder="1" value={amount} onChange={(e) => setAmount(e.target.value)} />
              {payment?.kind === "credits" && (
                <p className="mt-1 text-xs text-muted-foreground">Max this trade {quote ? fmt(quote.maxSwarm) : "—"} SWARM</p>
              )}
            </div>
            {payment?.kind === "credits" && quote && quote.swarm > 0 && (
              <div className="rounded-md border bg-muted/40 p-2 text-xs space-y-0.5">
                <Row k="Cost" v={`${quote.credits.toLocaleString()} Labor`} />
                <Row k="Average price" v={`${fmt(quote.avgCreditsPerSwarm, 2)} Labor / SWARM`} />
                {quote.error && <p className="pt-1 text-destructive">{quote.error}</p>}
              </div>
            )}
            {payToken && tokenQuote && Number(amount) > 0 && (
              <div className="rounded-md border bg-muted/40 p-2 text-xs space-y-0.5">
                <Row k="You receive" v={`${fmt(tokenQuote.out, 6)} SWARM`} />
                <Row k={`Vault holds`} v={`${fmt(held[payToken.contract ?? ""] ?? 0, 2)} ${payToken.symbol}`} />
                {tokenQuote.error && <p className="pt-1 text-destructive">{tokenQuote.error}</p>}
              </div>
            )}
            {!canTrade && <p className="text-xs text-muted-foreground">{reason}</p>}
            {creatorId && creatorQuote && (
              <div className="rounded-md border bg-muted/40 p-2 text-xs space-y-0.5">
                <Row k="Live profile-market rate" v={liveRate > 0 ? `${fmt(liveRate, 6)} SWARM / ${payment?.symbol}` : "Unavailable"} />
                {Number(amount) > 0 && <Row k="You receive" v={`${fmt(creatorQuote.out, 6)} SWARM`} />}
                {Number(amount) > 0 && creatorQuote.error && <p className="pt-1 text-destructive">{creatorQuote.error}</p>}
              </div>
            )}
            {unsupportedPayment && <p role="status" className="text-xs text-muted-foreground">{payment.symbol} is held in your Native wallet. Vault payment settlement for this asset is not available yet; no tokens will be deducted.</p>}
            {creatorId ? (
              <Button type="button" className="w-full" disabled={busy || !canTrade || !user?.id || !creatorQuote || !!creatorQuote.error}
                onClick={() => { if (!user?.id || !canTrade) return; const userId = user.id; void run(async () => {
                  const q = await swapCreatorTokenForSwarm(userId, creatorId, Number(amount), liveRate); return `Received ${fmt(q.out, 6)} SWARM`;
                }); }}>
                {busy ? "Swapping…" : `Swap ${payment?.symbol} for SWARM`}
              </Button>
            ) : payToken ? (
              <Button type="button" className="w-full" disabled={busy || !canTrade || !user?.id || !tokenQuote || !!tokenQuote.error}
                onClick={() => { if (!user?.id || !payToken.contract || !canTrade) return; const userId = user.id; const contract = payToken.contract; void run(async () => { const q = await swapTokenForSwarm(userId, contract, Number(amount)); return `Received ${fmt(q.out, 6)} SWARM`; }); }}>
                {busy ? "Swapping…" : `Swap ${payToken.symbol} for SWARM`}
              </Button>
            ) : (
              <Button type="button" className="w-full" disabled={busy || !canTrade || !user?.id || payment?.kind !== "credits" || !quote || !!quote.error} onClick={buy}>
                {busy ? "Buying…" : "Buy from vault"}
              </Button>
            )}
            <p className="text-[10px] text-muted-foreground">
              {creatorId ? "Creator tokens you pay stay in the Market Vault." : "Deposited tokens must be synced to a peer before use. Tokens you pay stay in the vault for future sellers."}
            </p>
          </TabsContent>
          <TabsContent value="sell" className="space-y-3">
            <div>
              <Label>Receive</Label>
              <Select value={sellFor} onValueChange={setSellFor}>
                <SelectTrigger><SelectValue placeholder="Choose what the vault pays you in" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="credits" disabled={creditReserve <= 0}>Labor credits (vault holds {creditReserve.toLocaleString()})</SelectItem>
                  {tokens.map((t) => (
                    <SelectItem key={customTokenRef(t)} value={customTokenRef(t)} disabled={(held[customTokenRef(t)] ?? 0) <= 0}>
                      {t.symbol} (vault holds {fmt(held[customTokenRef(t)] ?? 0, 2)})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {tokens.length === 0 && !sellCredits && <p className="mt-1 text-xs text-muted-foreground">To receive a token, add it in your wallet's Assets tab first.</p>}
            </div>
            <div>
              <Label htmlFor="vault-sell">SWARM to sell</Label>
              <Input id="vault-sell" type="number" min="0" step="0.0001" placeholder="1" value={sellAmount} onChange={(e) => setSellAmount(e.target.value)} />
              <p className="mt-1 text-xs text-muted-foreground">You have {fmt(swarm)} SWARM</p>
            </div>
            {(sellToken || sellCredits) && sellQuote && Number(sellAmount) > 0 && (
              <div className="rounded-md border bg-muted/40 p-2 text-xs">
                <Row k="You receive" v={`${fmt(sellQuote.out, 6)} ${sellSymbol}`} />
                {sellQuote.error && <p className="pt-1 text-destructive">{sellQuote.error}</p>}
              </div>
            )}
            <Button type="button" className="w-full" disabled={busy || !canTrade || !user?.id || !(sellToken || sellCredits) || !sellQuote || !!sellQuote.error}
              onClick={() => {
                if (!user?.id || !canTrade) return;
                const userId = user.id;
                if (sellCredits) {
                  void run(async () => { const q = await sellSwarmForCredits(userId, Number(sellAmount)); return `Received ${q.out.toLocaleString()} Labor`; });
                  return;
                }
                if (!sellToken) return;
                const token = sellToken;
                void run(async () => { const q = await swapSwarmForToken(userId, customTokenRef(token), Number(sellAmount)); return `Received ${fmt(q.out, 6)} ${token.symbol}`; });
              }}>
              {busy ? "Selling…" : "Sell to vault"}
            </Button>
          </TabsContent>
        </Tabs>
      </CardContent>
    </Card>
  );
}

function Stat({ label, value, icon }: { label: string; value: string; icon?: boolean }) {
  return (
    <div className="rounded-md border p-2">
      <div className="flex items-center gap-1 text-muted-foreground">{icon && <Lock className="h-3 w-3" />}{label}</div>
      <div className="font-semibold">{value}</div>
    </div>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex justify-between"><span className="text-muted-foreground">{k}</span><span className="font-medium text-foreground">{v}</span></div>
  );
}
